-- ============================================================================
-- ENCOMENDA FÁCIL — CORREÇÃO SQL CONSOLIDADA, MÍNIMA E IDEMPOTENTE
-- Corrige:
--   1. Erro 42501 em INSERT ... RETURNING * ao criar estabelecimento novo
--      (establishments_select_member agora aceita auth.uid() = owner_id).
--   2. Criação automática do vínculo 'owner' via SECURITY DEFINER.
--   3. Priorização de establishments.owner_id = auth.uid() como 'owner'.
--   4. Compatibilidade não destrutiva de registros antigos em establishment_members.
-- Preserva RLS 100% ativo e isolamento multi-tenant sem apagar nenhum dado,
-- sem criar contas/lojas adicionais e sem relaxar permissões das demais tabelas.
-- ============================================================================

-- ============================================================================
-- DIAGNÓSTICO OPCIONAL (SOMENTE LEITURA)
-- Descomente e execute separadamente caso deseje inspecionar antes da migração:
--
-- select
--   u.id as user_id,
--   u.email,
--   e.id as establishment_id,
--   e.name as establishment_name,
--   e.owner_id,
--   (e.owner_id = u.id) as is_owner_on_establishments,
--   m.role as recorded_member_role
-- from auth.users u
-- left join public.establishment_members m on m.user_id = u.id
-- left join public.establishments e on e.id = m.establishment_id or e.owner_id = u.id
-- where lower(u.email) = lower('enzorvalerio9@gmail.com');
--
-- select role, count(*) as total_registros
-- from public.establishment_members
-- group by role;
-- ============================================================================

begin;

-- 1. Garante RLS ativo nas tabelas de posse e vínculo
alter table public.establishments enable row level security;
alter table public.establishment_members enable row level security;

-- 2. Remove constraints CHECK legadas sobre role em establishment_members
--    (permite normalizar papéis antigos antes de reaplicar a constraint canônica)
do $$
declare
  v_constraint record;
begin
  for v_constraint in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'establishment_members'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%role%'
  loop
    execute format('alter table public.establishment_members drop constraint if exists %I', v_constraint.conname);
  end loop;
end $$;

-- 3. Normaliza vínculos antigos sem excluir registros nem elevar terceiros indevidamente
-- 3A. Todo usuário listado como owner_id na loja recebe 'owner'
update public.establishment_members m
set role = 'owner'
from public.establishments e
where m.establishment_id = e.id
  and m.user_id = e.owner_id
  and m.role is distinct from 'owner';

-- 3B. Papéis legados de outros membros viram 'manager' ou 'staff'
update public.establishment_members m
set role = case
  when lower(trim(m.role)) in ('manager', 'gerente', 'chefe', 'dono', 'proprietario', 'proprietário', 'admin', 'administrador') then 'manager'
  else 'staff'
end
where m.role is null
   or m.role not in ('owner', 'manager', 'staff');

-- 3C. Garante que todo estabelecimento existente tenha seu owner_id vinculado como 'owner'
insert into public.establishment_members (establishment_id, user_id, role)
select e.id, e.owner_id, 'owner'
from public.establishments e
where e.owner_id is not null
on conflict (establishment_id, user_id) do update
  set role = 'owner';

-- 3D. Reaplica default e constraint canônica em establishment_members.role
alter table public.establishment_members
  alter column role set default 'staff';

alter table public.establishment_members
  add constraint establishment_members_role_check
  check (role in ('owner', 'manager', 'staff'));

-- 4. Garante que o trigger de criação automática do vínculo 'owner' rode com SECURITY DEFINER
create or replace function public.auto_add_owner_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.establishment_members (establishment_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict (establishment_id, user_id) do update
    set role = 'owner';
  return new;
end;
$$;

revoke all on function public.auto_add_owner_member() from public, anon, authenticated;

drop trigger if exists trg_establishments_auto_owner on public.establishments;
create trigger trg_establishments_auto_owner after insert on public.establishments
  for each row execute function public.auto_add_owner_member();

-- 5. Atualiza funções de autorização:
--    - Prioriza establishments.owner_id = auth.uid() -> 'owner'
--    - Reconhece strings legadas defensivamente sem expor execução para anon
create or replace function public.get_establishment_role(target_establishment_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when auth.uid() is null then null
    when exists (
      select 1
      from public.establishments e
      where e.id = target_establishment_id
        and e.owner_id = auth.uid()
    ) then 'owner'
    else (
      select case
        when lower(trim(m.role)) in ('owner') then 'owner'
        when lower(trim(m.role)) in ('manager', 'gerente', 'chefe', 'dono', 'proprietario', 'proprietário', 'admin', 'administrador') then 'manager'
        when lower(trim(m.role)) in ('staff', 'trabalhador', 'produtor', 'funcionario', 'funcionário', 'atendente', 'membro', 'member') then 'staff'
        else 'staff'
      end
      from public.establishment_members m
      where m.establishment_id = target_establishment_id
        and m.user_id = auth.uid()
      limit 1
    )
  end;
$$;

create or replace function public.is_establishment_member(target_establishment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.get_establishment_role(target_establishment_id) is not null;
$$;

create or replace function public.has_establishment_role(
  target_establishment_id uuid,
  allowed_roles text[]
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    public.get_establishment_role(target_establishment_id) = any(allowed_roles),
    false
  );
$$;

revoke all on function public.get_establishment_role(uuid) from public, anon;
grant execute on function public.get_establishment_role(uuid) to authenticated;

revoke all on function public.is_establishment_member(uuid) from public, anon;
grant execute on function public.is_establishment_member(uuid) to authenticated;

revoke all on function public.has_establishment_role(uuid, text[]) from public, anon;
grant execute on function public.has_establishment_role(uuid, text[]) to authenticated;

-- 6. Corrige as políticas RLS essenciais de posse e vínculo (sem enfraquecer isolamento)
drop policy if exists "establishments_select_member" on public.establishments;
create policy "establishments_select_member" on public.establishments
  for select to authenticated
  using (auth.uid() = owner_id or public.is_establishment_member(id));

drop policy if exists "establishments_insert_owner" on public.establishments;
create policy "establishments_insert_owner" on public.establishments
  for insert to authenticated
  with check (auth.uid() = owner_id);

drop policy if exists "establishments_update_owner" on public.establishments;
create policy "establishments_update_owner" on public.establishments
  for update to authenticated
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

drop policy if exists "establishments_delete_owner" on public.establishments;
create policy "establishments_delete_owner" on public.establishments
  for delete to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "members_select_same_establishment" on public.establishment_members;
create policy "members_select_same_establishment" on public.establishment_members
  for select to authenticated
  using (user_id = auth.uid() or public.is_establishment_member(establishment_id));

drop policy if exists "members_manage_owner" on public.establishment_members;
drop policy if exists "members_insert_owner" on public.establishment_members;
create policy "members_insert_owner" on public.establishment_members
  for insert to authenticated
  with check (
    public.has_establishment_role(establishment_id, array['owner'])
    and role in ('manager', 'staff')
  );

drop policy if exists "members_update_owner" on public.establishment_members;
create policy "members_update_owner" on public.establishment_members
  for update to authenticated
  using (
    public.has_establishment_role(establishment_id, array['owner'])
    and user_id <> auth.uid()
  )
  with check (
    public.has_establishment_role(establishment_id, array['owner'])
    and user_id <> auth.uid()
    and role in ('manager', 'staff')
  );

drop policy if exists "members_delete_owner" on public.establishment_members;
create policy "members_delete_owner" on public.establishment_members
  for delete to authenticated
  using (
    public.has_establishment_role(establishment_id, array['owner'])
    and user_id <> auth.uid()
  );

commit;
