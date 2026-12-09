-- ============================================================================
-- ENCOMENDA FÁCIL — ESTRUTURA SQL COMPLETA E RLS PARA SUPABASE
-- Arquitetura multi-tenant isolada por establishment_id, com RBAC (owner,
-- manager, staff), integridade referencial composta, bloqueio concorrente
-- em pagamentos, auditoria automática de recorded_by e estoque com limites.
--
-- Seguro para execução em projetos Supabase novos e vazios (não destrutivo).
-- ============================================================================

create extension if not exists "pgcrypto";

-- ============================================================================
-- 0. FUNÇÕES AUXILIARES INTERNAS DE INTEGRIDADE E TIMESTAMPS
-- ============================================================================
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.prevent_establishment_id_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.establishment_id is distinct from old.establishment_id then
    raise exception 'Não é permitido alterar o estabelecimento de um registro existente.';
  end if;
  return new;
end;
$$;

create or replace function public.enforce_recorded_by()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then
      if new.recorded_by is not null and new.recorded_by <> auth.uid() then
        raise exception 'Não é permitido registrar uma operação em nome de outro usuário.';
      end if;
      new.recorded_by := auth.uid();
    elsif new.recorded_by is null then
      raise exception 'O usuário responsável (recorded_by) é obrigatório.';
    end if;
  elsif tg_op = 'UPDATE' then
    if new.recorded_by is distinct from old.recorded_by then
      raise exception 'Não é permitido alterar o usuário responsável por este registro.';
    end if;
  end if;

  return new;
end;
$$;

-- ============================================================================
-- 1. ESTABELECIMENTOS E MEMBROS (MULTI-TENANT + RBAC)
-- ============================================================================
create table if not exists public.establishments (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  slug text not null unique check (length(trim(slug)) > 0),
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.establishment_members (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references public.establishments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'staff' check (role in ('owner', 'manager', 'staff')),
  created_at timestamptz not null default now(),
  unique (establishment_id, user_id)
);

-- Adiciona automaticamente o proprietário como membro 'owner' ao criar estabelecimento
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

-- Funções de verificação do papel do usuário autenticado (usadas nas políticas RLS)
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
      select m.role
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

-- ============================================================================
-- 2. CONFIGURAÇÕES DO ESTABELECIMENTO
-- ============================================================================
create table if not exists public.establishment_settings (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null unique references public.establishments(id) on delete cascade,
  shop_name text not null default 'Encomenda Fácil' check (length(trim(shop_name)) > 0),
  whatsapp text,
  email text,
  seasonal_decor_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- 3. CLIENTES
-- ============================================================================
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references public.establishments(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  initials text not null check (length(trim(initials)) > 0),
  phone text,
  email text,
  total_orders integer not null default 0 check (total_orders >= 0),
  total_spent numeric(12, 2) not null default 0 check (total_spent >= 0),
  since_label text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_customers_establishment_id unique (establishment_id, id)
);

create or replace function public.protect_customer_financials()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if pg_trigger_depth() = 1 then
    if tg_op = 'INSERT' then
      new.total_orders := 0;
      new.total_spent := 0;
    elsif tg_op = 'UPDATE' and (
      new.total_orders is distinct from old.total_orders
      or new.total_spent is distinct from old.total_spent
    ) then
      raise exception 'Os totais de pedidos e valor comprado do cliente são calculados automaticamente pelos pedidos.';
    end if;
  end if;
  return new;
end;
$$;

-- ============================================================================
-- 4. PRODUTOS
-- ============================================================================
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references public.establishments(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  category text not null check (length(trim(category)) > 0),
  unit text not null default 'un.' check (length(trim(unit)) > 0),
  cost_price numeric(12, 2) not null default 0 check (cost_price >= 0),
  sale_price numeric(12, 2) not null default 0 check (sale_price >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_products_establishment_id unique (establishment_id, id)
);

-- ============================================================================
-- 5. ESTOQUE (COM ESTOQUE MÍNIMO, MÁXIMO E ALERTAS AUTOMÁTICOS)
-- ============================================================================
create table if not exists public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references public.establishments(id) on delete cascade,
  product_id uuid not null unique,
  quantity numeric(12, 3) not null default 0 check (quantity >= 0),
  min_quantity numeric(12, 3) not null default 0 check (min_quantity >= 0),
  max_quantity numeric(12, 3) check (max_quantity is null or (max_quantity >= 0 and max_quantity >= min_quantity)),
  level text not null default 'ok' check (level in ('ok', 'low', 'critical', 'overstock')),
  updated_at timestamptz not null default now(),
  constraint fk_inventory_product_same_establishment
    foreign key (establishment_id, product_id)
    references public.products(establishment_id, id)
    on delete cascade
);

create or replace function public.protect_inventory_limits()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is not null and public.get_establishment_role(new.establishment_id) = 'staff' then
    if new.product_id is distinct from old.product_id
       or new.min_quantity is distinct from old.min_quantity
       or new.max_quantity is distinct from old.max_quantity then
      raise exception 'Funcionários podem atualizar apenas a quantidade em estoque, não os limites mínimo e máximo.';
    end if;
  end if;
  return new;
end;
$$;

-- Atualiza automaticamente o nível de alerta de estoque (crítico, baixo, adequado ou acima do máximo)
create or replace function public.sync_inventory_level()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.quantity <= 0 or (new.min_quantity > 0 and new.quantity <= (new.min_quantity * 0.5)) then
    new.level := 'critical';
  elsif new.quantity <= new.min_quantity then
    new.level := 'low';
  elsif new.max_quantity is not null and new.max_quantity > 0 and new.quantity > new.max_quantity then
    new.level := 'overstock';
  else
    new.level := 'ok';
  end if;
  return new;
end;
$$;

-- ============================================================================
-- 6. PEDIDOS (COM TOTAIS, CUSTO, PAGO E SALDO PENDENTE)
-- ============================================================================
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references public.establishments(id) on delete cascade,
  customer_id uuid,
  code text not null check (length(trim(code)) > 0),
  customer_name text not null check (length(trim(customer_name)) > 0),
  item_summary text not null check (length(trim(item_summary)) > 0),
  delivery_date date not null,
  delivery_time time not null default '10:00',
  amount numeric(12, 2) not null default 0 check (amount >= 0),
  total_cost numeric(12, 2) not null default 0 check (total_cost >= 0),
  paid_amount numeric(12, 2) not null default 0 check (paid_amount >= 0),
  pending_amount numeric(12, 2) generated always as (greatest(amount - paid_amount, 0)) stored,
  payment_status text not null default 'Pendente' check (payment_status in ('Pendente', 'Parcial', 'Pago')),
  status text not null default 'Confirmado' check (status in ('Confirmado', 'Em produção', 'Pronto', 'Entregue')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (establishment_id, code),
  constraint uq_orders_establishment_id unique (establishment_id, id),
  constraint fk_orders_customer_same_establishment
    foreign key (establishment_id, customer_id)
    references public.customers(establishment_id, id)
    on delete set null (customer_id)
);

create or replace function public.validate_order_amounts()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_role text;
begin
  v_role := case
    when auth.uid() is not null then public.get_establishment_role(new.establishment_id)
    else null
  end;

  if tg_op = 'INSERT' and pg_trigger_depth() = 1 then
    new.paid_amount := 0;
    if v_role = 'staff' then
      new.total_cost := 0;
    end if;
  elsif tg_op = 'UPDATE' and pg_trigger_depth() = 1 then
    if new.paid_amount is distinct from old.paid_amount then
      raise exception 'O valor pago do pedido é calculado automaticamente pelos registros da tabela payments.';
    end if;

    if v_role = 'staff' and (
      new.amount is distinct from old.amount
      or new.total_cost is distinct from old.total_cost
    ) then
      raise exception 'Funcionários não podem alterar diretamente os valores financeiros de um pedido existente.';
    end if;

    if new.amount is distinct from old.amount and exists (
      select 1 from public.order_items oi where oi.order_id = new.id
    ) then
      raise exception 'O valor de pedidos com itens cadastrados deve ser alterado pela tabela order_items.';
    end if;
  end if;

  if new.amount < new.paid_amount then
    raise exception 'O valor total do pedido (%) não pode ser menor que o valor já pago (%).', new.amount, new.paid_amount;
  end if;

  if new.paid_amount <= 0 then
    new.payment_status := 'Pendente';
  elsif new.amount > 0 and new.paid_amount >= new.amount then
    new.payment_status := 'Pago';
  else
    new.payment_status := 'Parcial';
  end if;

  return new;
end;
$$;

-- Recalcula total_orders e total_spent do cliente de forma idempotente e segura contra concorrência
create or replace function public.sync_customer_order_stats()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_est_id uuid;
  v_target_customer_id uuid;
  v_total_orders integer;
  v_total_spent numeric(12, 2);
begin
  v_est_id := coalesce(new.establishment_id, old.establishment_id);

  -- Recalcula o cliente anterior em caso de exclusão do pedido ou troca de cliente
  if tg_op in ('UPDATE', 'DELETE') and old.customer_id is not null then
    if tg_op = 'DELETE' or old.customer_id is distinct from new.customer_id then
      v_target_customer_id := old.customer_id;

      perform 1
      from public.customers c
      where c.id = v_target_customer_id
        and c.establishment_id = v_est_id
      for update;

      if found then
        select
          count(*)::integer,
          coalesce(sum(o.amount), 0)
        into v_total_orders, v_total_spent
        from public.orders o
        where o.establishment_id = v_est_id
          and o.customer_id = v_target_customer_id;

        update public.customers
        set
          total_orders = v_total_orders,
          total_spent = v_total_spent
        where id = v_target_customer_id
          and establishment_id = v_est_id;
      end if;
    end if;
  end if;

  -- Recalcula o cliente atual após inserção ou alteração do pedido
  if tg_op in ('INSERT', 'UPDATE') and new.customer_id is not null then
    v_target_customer_id := new.customer_id;

    perform 1
    from public.customers c
    where c.id = v_target_customer_id
      and c.establishment_id = v_est_id
    for update;

    if found then
      select
        count(*)::integer,
        coalesce(sum(o.amount), 0)
      into v_total_orders, v_total_spent
      from public.orders o
      where o.establishment_id = v_est_id
        and o.customer_id = v_target_customer_id;

      update public.customers
      set
        total_orders = v_total_orders,
        total_spent = v_total_spent
      where id = v_target_customer_id
        and establishment_id = v_est_id;
    end if;
  end if;

  return null;
end;
$$;

-- ============================================================================
-- 7. ITENS DOS PEDIDOS (SNAPSHOT DE PREÇO E CUSTO NO MOMENTO DA VENDA)
-- ============================================================================
create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references public.establishments(id) on delete cascade,
  order_id uuid not null,
  product_id uuid not null,
  product_name text,
  quantity numeric(12, 3) not null check (quantity > 0),
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  unit_cost numeric(12, 2) not null check (unit_cost >= 0),
  subtotal numeric(12, 2) generated always as (round(quantity * unit_price, 2)) stored,
  total_cost numeric(12, 2) generated always as (round(quantity * unit_cost, 2)) stored,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_order_items_order_same_establishment
    foreign key (establishment_id, order_id)
    references public.orders(establishment_id, id)
    on delete cascade,
  constraint fk_order_items_product_same_establishment
    foreign key (establishment_id, product_id)
    references public.products(establishment_id, id)
    on delete restrict
);

-- Impede transferência entre pedidos, trava alteração de preço/custo por staff e preenche snapshot
create or replace function public.populate_order_item_snapshot()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_product record;
  v_role text;
begin
  if tg_op = 'UPDATE' and new.order_id is distinct from old.order_id then
    raise exception 'Não é permitido transferir um item para outro pedido após a criação.';
  end if;

  v_role := case
    when auth.uid() is not null then public.get_establishment_role(new.establishment_id)
    else null
  end;

  select p.name, p.sale_price, p.cost_price
  into v_product
  from public.products p
  where p.id = new.product_id
    and p.establishment_id = new.establishment_id;

  if not found then
    raise exception 'Produto não pertence ao mesmo estabelecimento do pedido.';
  end if;

  if tg_op = 'INSERT' then
    if v_role = 'staff' then
      new.product_name := v_product.name;
      new.unit_price := v_product.sale_price;
      new.unit_cost := v_product.cost_price;
    else
      if new.product_name is null or length(trim(new.product_name)) = 0 then
        new.product_name := v_product.name;
      end if;
      if new.unit_price is null then
        new.unit_price := v_product.sale_price;
      end if;
      if new.unit_cost is null then
        new.unit_cost := v_product.cost_price;
      end if;
    end if;
  elsif tg_op = 'UPDATE' then
    if v_role = 'staff' and (
      new.product_id is distinct from old.product_id
      or new.product_name is distinct from old.product_name
      or new.unit_price is distinct from old.unit_price
      or new.unit_cost is distinct from old.unit_cost
    ) then
      raise exception 'Funcionários podem alterar apenas a quantidade ou observações do item.';
    end if;
  end if;

  return new;
end;
$$;

-- Recalcula valor total e custo total do pedido bloqueando a linha do pedido contra concorrência
create or replace function public.sync_order_totals_from_items()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id uuid;
  v_total_amount numeric(12, 2);
  v_total_cost numeric(12, 2);
  v_paid_amount numeric(12, 2);
begin
  v_order_id := coalesce(new.order_id, old.order_id);

  select o.paid_amount
  into v_paid_amount
  from public.orders o
  where o.id = v_order_id
  for update;

  if not found then
    return null;
  end if;

  select
    coalesce(sum(oi.subtotal), 0),
    coalesce(sum(oi.total_cost), 0)
  into v_total_amount, v_total_cost
  from public.order_items oi
  where oi.order_id = v_order_id;

  if v_total_amount < coalesce(v_paid_amount, 0) then
    raise exception 'O total dos itens (%) não pode ser menor que o valor já pago (%).', v_total_amount, v_paid_amount;
  end if;

  update public.orders
  set
    amount = v_total_amount,
    total_cost = v_total_cost
  where id = v_order_id;

  return null;
end;
$$;

-- ============================================================================
-- 8. PAGAMENTOS (PARCIAIS E COMPLETOS POR PEDIDO)
-- ============================================================================
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references public.establishments(id) on delete cascade,
  order_id uuid not null,
  amount numeric(12, 2) not null check (amount > 0),
  payment_method text not null check (
    payment_method in ('Dinheiro', 'Pix', 'Cartão de crédito', 'Cartão de débito', 'Transferência', 'Outro')
  ),
  payment_date timestamptz not null default now(),
  status text not null default 'Pago' check (status in ('Pendente', 'Pago', 'Cancelado', 'Estornado')),
  notes text,
  recorded_by uuid not null default auth.uid() references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_payments_order_same_establishment
    foreign key (establishment_id, order_id)
    references public.orders(establishment_id, id)
    on delete restrict
);

-- Bloqueia transferência entre pedidos e impede pagamentos acima do pedido com SELECT ... FOR UPDATE
create or replace function public.validate_payment_consistency()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_amount numeric(12, 2);
  v_other_paid numeric(12, 2);
begin
  if tg_op = 'INSERT'
     and auth.uid() is not null
     and public.get_establishment_role(new.establishment_id) = 'staff'
     and new.status is distinct from 'Pago' then
    raise exception 'Funcionários só podem registrar pagamentos com status Pago.';
  end if;

  if tg_op = 'UPDATE' and new.order_id is distinct from old.order_id then
    raise exception 'Não é permitido transferir um pagamento para outro pedido após o registro.';
  end if;

  if new.status = 'Pago' then
    select o.amount
    into v_order_amount
    from public.orders o
    where o.id = new.order_id
      and o.establishment_id = new.establishment_id
    for update;

    if v_order_amount is null then
      raise exception 'Pedido não encontrado para este estabelecimento.';
    end if;

    select coalesce(sum(p.amount), 0)
    into v_other_paid
    from public.payments p
    where p.order_id = new.order_id
      and p.status = 'Pago'
      and p.id <> new.id;

    if (v_other_paid + new.amount) > v_order_amount then
      raise exception 'A soma dos pagamentos (%) excede o valor total do pedido (%).', (v_other_paid + new.amount), v_order_amount;
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.sync_order_payment_totals()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id uuid;
  v_order_amount numeric(12, 2);
  v_paid_total numeric(12, 2);
begin
  v_order_id := coalesce(new.order_id, old.order_id);

  select o.amount
  into v_order_amount
  from public.orders o
  where o.id = v_order_id
  for update;

  if not found then
    return null;
  end if;

  select coalesce(sum(p.amount), 0)
  into v_paid_total
  from public.payments p
  where p.order_id = v_order_id
    and p.status = 'Pago';

  update public.orders
  set paid_amount = v_paid_total
  where id = v_order_id;

  return null;
end;
$$;

-- ============================================================================
-- 9. DESPESAS
-- ============================================================================
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references public.establishments(id) on delete cascade,
  description text not null check (length(trim(description)) > 0),
  category text not null check (length(trim(category)) > 0),
  amount numeric(12, 2) not null check (amount > 0),
  expense_date date not null default current_date,
  payment_method text,
  notes text,
  recorded_by uuid not null default auth.uid() references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- 10. PRODUÇÃO
-- ============================================================================
create table if not exists public.production_tasks (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references public.establishments(id) on delete cascade,
  order_id uuid not null unique,
  stage text not null default 'A preparar' check (stage in ('A preparar', 'Em produção', 'Prontos', 'Concluído')),
  scheduled_date date not null,
  scheduled_time time not null default '10:00',
  notes text,
  updated_at timestamptz not null default now(),
  constraint fk_production_order_same_establishment
    foreign key (establishment_id, order_id)
    references public.orders(establishment_id, id)
    on delete cascade
);

-- ============================================================================
-- 11. ENTREGAS
-- ============================================================================
create table if not exists public.deliveries (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references public.establishments(id) on delete cascade,
  order_id uuid not null unique,
  scheduled_date date not null,
  scheduled_time time not null default '10:00',
  address text,
  status text not null default 'Agendada' check (status in ('Agendada', 'Em rota', 'Entregue', 'Cancelada')),
  dispatched_at timestamptz,
  delivered_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint fk_deliveries_order_same_establishment
    foreign key (establishment_id, order_id)
    references public.orders(establishment_id, id)
    on delete cascade
);

-- ============================================================================
-- 12. GARANTIA NÃO DESTRUTIVA DE COLUNAS EM BANCOS EXISTENTES
-- ============================================================================
alter table public.inventory_items
  add column if not exists max_quantity numeric(12, 3);

alter table public.orders
  add column if not exists total_cost numeric(12, 2) not null default 0,
  add column if not exists paid_amount numeric(12, 2) not null default 0,
  add column if not exists payment_status text not null default 'Pendente';

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'orders' and column_name = 'pending_amount'
  ) then
    alter table public.orders
      add column pending_amount numeric(12, 2) generated always as (greatest(amount - paid_amount, 0)) stored;
  end if;
end $$;

-- ============================================================================
-- 13. VIEWS ANALÍTICAS (RESPEITANDO RLS COM security_invoker = true)
-- ============================================================================
create or replace view public.inventory_alerts
with (security_invoker = true) as
select
  i.id,
  i.establishment_id,
  i.product_id,
  p.name as product_name,
  p.category,
  p.unit,
  i.quantity,
  i.min_quantity,
  i.max_quantity,
  i.level,
  case
    when i.level = 'critical' then 'Estoque crítico'
    when i.level = 'low' then 'Estoque baixo'
    when i.level = 'overstock' then 'Acima do máximo'
    else 'Estoque adequado'
  end as alert_label,
  i.updated_at
from public.inventory_items i
join public.products p
  on p.id = i.product_id
 and p.establishment_id = i.establishment_id;

create or replace view public.order_financial_summary
with (security_invoker = true) as
select
  o.id as order_id,
  o.establishment_id,
  o.code,
  o.customer_name,
  o.delivery_date,
  o.status as order_status,
  o.amount as total_amount,
  o.total_cost,
  (o.amount - o.total_cost) as gross_profit,
  o.paid_amount,
  o.pending_amount,
  o.payment_status
from public.orders o;

create or replace view public.monthly_financial_summary
with (security_invoker = true) as
with monthly_orders as (
  select
    o.establishment_id,
    date_trunc('month', o.delivery_date::timestamp)::date as period_month,
    coalesce(sum(o.amount), 0) as total_revenue,
    coalesce(sum(o.total_cost), 0) as total_product_cost,
    coalesce(sum(o.paid_amount), 0) as total_received,
    coalesce(sum(o.pending_amount), 0) as total_pending
  from public.orders o
  group by o.establishment_id, date_trunc('month', o.delivery_date::timestamp)::date
),
monthly_expenses as (
  select
    e.establishment_id,
    date_trunc('month', e.expense_date::timestamp)::date as period_month,
    coalesce(sum(e.amount), 0) as total_expenses
  from public.expenses e
  group by e.establishment_id, date_trunc('month', e.expense_date::timestamp)::date
)
select
  coalesce(mo.establishment_id, me.establishment_id) as establishment_id,
  coalesce(mo.period_month, me.period_month) as period_month,
  coalesce(mo.total_revenue, 0) as total_revenue,
  coalesce(mo.total_received, 0) as total_received,
  coalesce(mo.total_pending, 0) as total_pending,
  coalesce(mo.total_product_cost, 0) as total_product_cost,
  coalesce(me.total_expenses, 0) as total_expenses,
  (
    coalesce(mo.total_revenue, 0)
    - coalesce(mo.total_product_cost, 0)
    - coalesce(me.total_expenses, 0)
  ) as net_profit
from monthly_orders mo
full outer join monthly_expenses me
  on mo.establishment_id = me.establishment_id
 and mo.period_month = me.period_month;

-- ============================================================================
-- 14. ÍNDICES PARA DESEMPENHO POR ESTABELECIMENTO
-- ============================================================================
create index if not exists idx_establishment_members_user on public.establishment_members(user_id);
create index if not exists idx_customers_establishment on public.customers(establishment_id);
create index if not exists idx_products_establishment on public.products(establishment_id);
create index if not exists idx_inventory_establishment on public.inventory_items(establishment_id);
create index if not exists idx_orders_establishment_date on public.orders(establishment_id, delivery_date);
create index if not exists idx_orders_establishment_customer on public.orders(establishment_id, customer_id);
create index if not exists idx_order_items_establishment_order on public.order_items(establishment_id, order_id);
create index if not exists idx_order_items_product on public.order_items(establishment_id, product_id);
create index if not exists idx_payments_establishment_order on public.payments(establishment_id, order_id);
create index if not exists idx_payments_establishment_date on public.payments(establishment_id, payment_date);
create index if not exists idx_expenses_establishment_date on public.expenses(establishment_id, expense_date);
create index if not exists idx_production_establishment_date on public.production_tasks(establishment_id, scheduled_date);
create index if not exists idx_deliveries_establishment_date on public.deliveries(establishment_id, scheduled_date);

-- ============================================================================
-- 15. TRIGGERS DE TIMESTAMPS, PERMISSÕES E INTEGRIDADE (ORDEM DETERMINÍSTICA)
-- ============================================================================
drop trigger if exists trg_establishments_updated on public.establishments;
create trigger trg_establishments_updated before update on public.establishments
  for each row execute function public.set_updated_at();

drop trigger if exists trg_establishments_auto_owner on public.establishments;
create trigger trg_establishments_auto_owner after insert on public.establishments
  for each row execute function public.auto_add_owner_member();

drop trigger if exists trg_settings_updated on public.establishment_settings;
drop trigger if exists trg_settings_lock_est on public.establishment_settings;
drop trigger if exists trg_settings_01_lock_est on public.establishment_settings;
create trigger trg_settings_01_lock_est before update on public.establishment_settings
  for each row execute function public.prevent_establishment_id_change();
drop trigger if exists trg_settings_02_updated on public.establishment_settings;
create trigger trg_settings_02_updated before update on public.establishment_settings
  for each row execute function public.set_updated_at();

drop trigger if exists trg_customers_updated on public.customers;
drop trigger if exists trg_customers_lock_est on public.customers;
drop trigger if exists trg_customers_01_lock_est on public.customers;
create trigger trg_customers_01_lock_est before update on public.customers
  for each row execute function public.prevent_establishment_id_change();
drop trigger if exists trg_customers_02_protect_fin on public.customers;
create trigger trg_customers_02_protect_fin before insert or update on public.customers
  for each row execute function public.protect_customer_financials();
drop trigger if exists trg_customers_03_updated on public.customers;
create trigger trg_customers_03_updated before update on public.customers
  for each row execute function public.set_updated_at();

drop trigger if exists trg_products_updated on public.products;
drop trigger if exists trg_products_lock_est on public.products;
drop trigger if exists trg_products_01_lock_est on public.products;
create trigger trg_products_01_lock_est before update on public.products
  for each row execute function public.prevent_establishment_id_change();
drop trigger if exists trg_products_02_updated on public.products;
create trigger trg_products_02_updated before update on public.products
  for each row execute function public.set_updated_at();

drop trigger if exists trg_inventory_updated on public.inventory_items;
drop trigger if exists trg_inventory_lock_est on public.inventory_items;
drop trigger if exists trg_inventory_sync_level on public.inventory_items;
drop trigger if exists trg_inventory_01_lock_est on public.inventory_items;
create trigger trg_inventory_01_lock_est before update on public.inventory_items
  for each row execute function public.prevent_establishment_id_change();
drop trigger if exists trg_inventory_02_protect_limits on public.inventory_items;
create trigger trg_inventory_02_protect_limits before update on public.inventory_items
  for each row execute function public.protect_inventory_limits();
drop trigger if exists trg_inventory_03_sync_level on public.inventory_items;
create trigger trg_inventory_03_sync_level before insert or update on public.inventory_items
  for each row execute function public.sync_inventory_level();
drop trigger if exists trg_inventory_04_updated on public.inventory_items;
create trigger trg_inventory_04_updated before update on public.inventory_items
  for each row execute function public.set_updated_at();

drop trigger if exists trg_orders_updated on public.orders;
drop trigger if exists trg_orders_lock_est on public.orders;
drop trigger if exists trg_orders_validate_amounts on public.orders;
drop trigger if exists trg_orders_01_lock_est on public.orders;
create trigger trg_orders_01_lock_est before update on public.orders
  for each row execute function public.prevent_establishment_id_change();
drop trigger if exists trg_orders_02_validate_amounts on public.orders;
create trigger trg_orders_02_validate_amounts before insert or update on public.orders
  for each row execute function public.validate_order_amounts();
drop trigger if exists trg_orders_03_updated on public.orders;
create trigger trg_orders_03_updated before update on public.orders
  for each row execute function public.set_updated_at();
drop trigger if exists trg_orders_04_sync_customer on public.orders;
create trigger trg_orders_04_sync_customer
  after insert or update of customer_id, amount or delete on public.orders
  for each row execute function public.sync_customer_order_stats();

drop trigger if exists trg_order_items_updated on public.order_items;
drop trigger if exists trg_order_items_lock_est on public.order_items;
drop trigger if exists trg_order_items_snapshot on public.order_items;
drop trigger if exists trg_order_items_sync_order on public.order_items;
drop trigger if exists trg_order_items_01_lock_est on public.order_items;
create trigger trg_order_items_01_lock_est before update on public.order_items
  for each row execute function public.prevent_establishment_id_change();
drop trigger if exists trg_order_items_02_snapshot on public.order_items;
create trigger trg_order_items_02_snapshot before insert or update on public.order_items
  for each row execute function public.populate_order_item_snapshot();
drop trigger if exists trg_order_items_03_updated on public.order_items;
create trigger trg_order_items_03_updated before update on public.order_items
  for each row execute function public.set_updated_at();
drop trigger if exists trg_order_items_04_sync_order on public.order_items;
create trigger trg_order_items_04_sync_order after insert or update or delete on public.order_items
  for each row execute function public.sync_order_totals_from_items();

drop trigger if exists trg_payments_updated on public.payments;
drop trigger if exists trg_payments_lock_est on public.payments;
drop trigger if exists trg_payments_validate on public.payments;
drop trigger if exists trg_payments_sync_order on public.payments;
drop trigger if exists trg_payments_01_lock_est on public.payments;
create trigger trg_payments_01_lock_est before update on public.payments
  for each row execute function public.prevent_establishment_id_change();
drop trigger if exists trg_payments_02_recorded_by on public.payments;
create trigger trg_payments_02_recorded_by before insert or update on public.payments
  for each row execute function public.enforce_recorded_by();
drop trigger if exists trg_payments_03_validate on public.payments;
create trigger trg_payments_03_validate before insert or update on public.payments
  for each row execute function public.validate_payment_consistency();
drop trigger if exists trg_payments_04_updated on public.payments;
create trigger trg_payments_04_updated before update on public.payments
  for each row execute function public.set_updated_at();
drop trigger if exists trg_payments_05_sync_order on public.payments;
create trigger trg_payments_05_sync_order after insert or update or delete on public.payments
  for each row execute function public.sync_order_payment_totals();

drop trigger if exists trg_expenses_updated on public.expenses;
drop trigger if exists trg_expenses_lock_est on public.expenses;
drop trigger if exists trg_expenses_01_lock_est on public.expenses;
create trigger trg_expenses_01_lock_est before update on public.expenses
  for each row execute function public.prevent_establishment_id_change();
drop trigger if exists trg_expenses_02_recorded_by on public.expenses;
create trigger trg_expenses_02_recorded_by before insert or update on public.expenses
  for each row execute function public.enforce_recorded_by();
drop trigger if exists trg_expenses_03_updated on public.expenses;
create trigger trg_expenses_03_updated before update on public.expenses
  for each row execute function public.set_updated_at();

drop trigger if exists trg_production_updated on public.production_tasks;
drop trigger if exists trg_production_lock_est on public.production_tasks;
drop trigger if exists trg_production_01_lock_est on public.production_tasks;
create trigger trg_production_01_lock_est before update on public.production_tasks
  for each row execute function public.prevent_establishment_id_change();
drop trigger if exists trg_production_02_updated on public.production_tasks;
create trigger trg_production_02_updated before update on public.production_tasks
  for each row execute function public.set_updated_at();

drop trigger if exists trg_deliveries_updated on public.deliveries;
drop trigger if exists trg_deliveries_lock_est on public.deliveries;
drop trigger if exists trg_deliveries_01_lock_est on public.deliveries;
create trigger trg_deliveries_01_lock_est before update on public.deliveries
  for each row execute function public.prevent_establishment_id_change();
drop trigger if exists trg_deliveries_02_updated on public.deliveries;
create trigger trg_deliveries_02_updated before update on public.deliveries
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 16. PERMISSÕES DE EXECUÇÃO DAS FUNÇÕES AUXILIARES
-- ============================================================================
revoke all on function public.get_establishment_role(uuid) from public, anon;
grant execute on function public.get_establishment_role(uuid) to authenticated;

revoke all on function public.is_establishment_member(uuid) from public, anon;
grant execute on function public.is_establishment_member(uuid) to authenticated;

revoke all on function public.has_establishment_role(uuid, text[]) from public, anon;
grant execute on function public.has_establishment_role(uuid, text[]) to authenticated;

revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.prevent_establishment_id_change() from public, anon, authenticated;
revoke all on function public.enforce_recorded_by() from public, anon, authenticated;
revoke all on function public.auto_add_owner_member() from public, anon, authenticated;
revoke all on function public.protect_customer_financials() from public, anon, authenticated;
revoke all on function public.protect_inventory_limits() from public, anon, authenticated;
revoke all on function public.sync_inventory_level() from public, anon, authenticated;
revoke all on function public.validate_order_amounts() from public, anon, authenticated;
revoke all on function public.sync_customer_order_stats() from public, anon, authenticated;
revoke all on function public.populate_order_item_snapshot() from public, anon, authenticated;
revoke all on function public.sync_order_totals_from_items() from public, anon, authenticated;
revoke all on function public.validate_payment_consistency() from public, anon, authenticated;
revoke all on function public.sync_order_payment_totals() from public, anon, authenticated;

-- ============================================================================
-- 17. ROW LEVEL SECURITY (RLS) — ISOLAMENTO MULTI-TENANT E RBAC
-- Perfis:
--   owner   -> controle total (equipe, configurações, financeiro e operação)
--   manager -> gestão operacional e financeira completa (sem excluir loja/membros)
--   staff   -> operação diária (clientes, pedidos, itens com preço oficial,
--              produção, entregas, quantidade em estoque e registro de pagamentos),
--              sem excluir registros, sem alterar preços/custos/limites/histórico
--              financeiro e sem acesso a despesas ou edição de configurações
-- ============================================================================
alter table public.establishments enable row level security;
alter table public.establishment_members enable row level security;
alter table public.establishment_settings enable row level security;
alter table public.customers enable row level security;
alter table public.products enable row level security;
alter table public.inventory_items enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payments enable row level security;
alter table public.expenses enable row level security;
alter table public.production_tasks enable row level security;
alter table public.deliveries enable row level security;

-- Establishments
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

-- Establishment Members (apenas owner gerencia equipe; membros visualizam)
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

-- Establishment Settings (todos leem; owner/manager alteram; só owner exclui)
drop policy if exists "settings_isolation_select" on public.establishment_settings;
create policy "settings_isolation_select" on public.establishment_settings
  for select to authenticated
  using (public.is_establishment_member(establishment_id));

drop policy if exists "settings_isolation_insert" on public.establishment_settings;
create policy "settings_isolation_insert" on public.establishment_settings
  for insert to authenticated
  with check (public.has_establishment_role(establishment_id, array['owner', 'manager']));

drop policy if exists "settings_isolation_update" on public.establishment_settings;
create policy "settings_isolation_update" on public.establishment_settings
  for update to authenticated
  using (public.has_establishment_role(establishment_id, array['owner', 'manager']))
  with check (public.has_establishment_role(establishment_id, array['owner', 'manager']));

drop policy if exists "settings_isolation_delete" on public.establishment_settings;
create policy "settings_isolation_delete" on public.establishment_settings
  for delete to authenticated
  using (public.has_establishment_role(establishment_id, array['owner']));

-- Customers (staff cria/edita dados cadastrais; owner/manager podem excluir)
drop policy if exists "customers_isolation_select" on public.customers;
create policy "customers_isolation_select" on public.customers
  for select to authenticated
  using (public.is_establishment_member(establishment_id));

drop policy if exists "customers_isolation_insert" on public.customers;
create policy "customers_isolation_insert" on public.customers
  for insert to authenticated
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "customers_isolation_update" on public.customers;
create policy "customers_isolation_update" on public.customers
  for update to authenticated
  using (public.is_establishment_member(establishment_id))
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "customers_isolation_delete" on public.customers;
create policy "customers_isolation_delete" on public.customers
  for delete to authenticated
  using (public.has_establishment_role(establishment_id, array['owner', 'manager']));

-- Products (staff apenas visualiza; owner/manager gerenciam catálogo, preços e custos)
drop policy if exists "products_isolation_select" on public.products;
create policy "products_isolation_select" on public.products
  for select to authenticated
  using (public.is_establishment_member(establishment_id));

drop policy if exists "products_isolation_insert" on public.products;
create policy "products_isolation_insert" on public.products
  for insert to authenticated
  with check (public.has_establishment_role(establishment_id, array['owner', 'manager']));

drop policy if exists "products_isolation_update" on public.products;
create policy "products_isolation_update" on public.products
  for update to authenticated
  using (public.has_establishment_role(establishment_id, array['owner', 'manager']))
  with check (public.has_establishment_role(establishment_id, array['owner', 'manager']));

drop policy if exists "products_isolation_delete" on public.products;
create policy "products_isolation_delete" on public.products
  for delete to authenticated
  using (public.has_establishment_role(establishment_id, array['owner', 'manager']));

-- Inventory Items (staff visualiza e atualiza apenas quantity; owner/manager criam, definem limites e removem)
drop policy if exists "inventory_isolation_select" on public.inventory_items;
create policy "inventory_isolation_select" on public.inventory_items
  for select to authenticated
  using (public.is_establishment_member(establishment_id));

drop policy if exists "inventory_isolation_insert" on public.inventory_items;
create policy "inventory_isolation_insert" on public.inventory_items
  for insert to authenticated
  with check (public.has_establishment_role(establishment_id, array['owner', 'manager']));

drop policy if exists "inventory_isolation_update" on public.inventory_items;
create policy "inventory_isolation_update" on public.inventory_items
  for update to authenticated
  using (public.is_establishment_member(establishment_id))
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "inventory_isolation_delete" on public.inventory_items;
create policy "inventory_isolation_delete" on public.inventory_items
  for delete to authenticated
  using (public.has_establishment_role(establishment_id, array['owner', 'manager']));

-- Orders (staff cria e atualiza status/entrega; apenas owner/manager podem excluir)
drop policy if exists "orders_isolation_select" on public.orders;
create policy "orders_isolation_select" on public.orders
  for select to authenticated
  using (public.is_establishment_member(establishment_id));

drop policy if exists "orders_isolation_insert" on public.orders;
create policy "orders_isolation_insert" on public.orders
  for insert to authenticated
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "orders_isolation_update" on public.orders;
create policy "orders_isolation_update" on public.orders
  for update to authenticated
  using (public.is_establishment_member(establishment_id))
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "orders_isolation_delete" on public.orders;
create policy "orders_isolation_delete" on public.orders
  for delete to authenticated
  using (public.has_establishment_role(establishment_id, array['owner', 'manager']));

-- Order Items (staff cria com preço/custo oficial do produto e ajusta quantidade; owner/manager editam/removem)
drop policy if exists "order_items_isolation_select" on public.order_items;
create policy "order_items_isolation_select" on public.order_items
  for select to authenticated
  using (public.is_establishment_member(establishment_id));

drop policy if exists "order_items_isolation_insert" on public.order_items;
create policy "order_items_isolation_insert" on public.order_items
  for insert to authenticated
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "order_items_isolation_update" on public.order_items;
create policy "order_items_isolation_update" on public.order_items
  for update to authenticated
  using (public.is_establishment_member(establishment_id))
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "order_items_isolation_delete" on public.order_items;
create policy "order_items_isolation_delete" on public.order_items
  for delete to authenticated
  using (public.has_establishment_role(establishment_id, array['owner', 'manager']));

-- Payments (staff registra em seu próprio nome; apenas owner/manager alteram status, estornam ou excluem)
drop policy if exists "payments_isolation_select" on public.payments;
create policy "payments_isolation_select" on public.payments
  for select to authenticated
  using (public.is_establishment_member(establishment_id));

drop policy if exists "payments_isolation_insert" on public.payments;
create policy "payments_isolation_insert" on public.payments
  for insert to authenticated
  with check (
    auth.uid() is not null
    and recorded_by = auth.uid()
    and (
      public.has_establishment_role(establishment_id, array['owner', 'manager'])
      or (
        public.has_establishment_role(establishment_id, array['staff'])
        and status = 'Pago'
      )
    )
  );

drop policy if exists "payments_isolation_update" on public.payments;
create policy "payments_isolation_update" on public.payments
  for update to authenticated
  using (public.has_establishment_role(establishment_id, array['owner', 'manager']))
  with check (public.has_establishment_role(establishment_id, array['owner', 'manager']));

drop policy if exists "payments_isolation_delete" on public.payments;
create policy "payments_isolation_delete" on public.payments
  for delete to authenticated
  using (public.has_establishment_role(establishment_id, array['owner', 'manager']));

-- Expenses (restrito a owner e manager; staff não acessa despesas financeiras)
drop policy if exists "expenses_isolation_select" on public.expenses;
create policy "expenses_isolation_select" on public.expenses
  for select to authenticated
  using (public.has_establishment_role(establishment_id, array['owner', 'manager']));

drop policy if exists "expenses_isolation_insert" on public.expenses;
create policy "expenses_isolation_insert" on public.expenses
  for insert to authenticated
  with check (
    auth.uid() is not null
    and public.has_establishment_role(establishment_id, array['owner', 'manager'])
    and recorded_by = auth.uid()
  );

drop policy if exists "expenses_isolation_update" on public.expenses;
create policy "expenses_isolation_update" on public.expenses
  for update to authenticated
  using (public.has_establishment_role(establishment_id, array['owner', 'manager']))
  with check (public.has_establishment_role(establishment_id, array['owner', 'manager']));

drop policy if exists "expenses_isolation_delete" on public.expenses;
create policy "expenses_isolation_delete" on public.expenses
  for delete to authenticated
  using (public.has_establishment_role(establishment_id, array['owner', 'manager']));

-- Production Tasks (staff cria/atualiza estágio; owner/manager excluem)
drop policy if exists "production_isolation_select" on public.production_tasks;
create policy "production_isolation_select" on public.production_tasks
  for select to authenticated
  using (public.is_establishment_member(establishment_id));

drop policy if exists "production_isolation_insert" on public.production_tasks;
create policy "production_isolation_insert" on public.production_tasks
  for insert to authenticated
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "production_isolation_update" on public.production_tasks;
create policy "production_isolation_update" on public.production_tasks
  for update to authenticated
  using (public.is_establishment_member(establishment_id))
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "production_isolation_delete" on public.production_tasks;
create policy "production_isolation_delete" on public.production_tasks
  for delete to authenticated
  using (public.has_establishment_role(establishment_id, array['owner', 'manager']));

-- Deliveries (staff cria/atualiza status de entrega; owner/manager excluem)
drop policy if exists "deliveries_isolation_select" on public.deliveries;
create policy "deliveries_isolation_select" on public.deliveries
  for select to authenticated
  using (public.is_establishment_member(establishment_id));

drop policy if exists "deliveries_isolation_insert" on public.deliveries;
create policy "deliveries_isolation_insert" on public.deliveries
  for insert to authenticated
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "deliveries_isolation_update" on public.deliveries;
create policy "deliveries_isolation_update" on public.deliveries
  for update to authenticated
  using (public.is_establishment_member(establishment_id))
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "deliveries_isolation_delete" on public.deliveries;
create policy "deliveries_isolation_delete" on public.deliveries
  for delete to authenticated
  using (public.has_establishment_role(establishment_id, array['owner', 'manager']));
