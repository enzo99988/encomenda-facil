-- ============================================================================
-- ENCOMENDA FÁCIL — LIBERAÇÃO DE OPERAÇÃO COMPLETA PARA TODOS OS MEMBROS
-- Script opcional e NÃO DESTRUTIVO (não cria, altera nem apaga tabelas).
--
-- Observação: usuários que criam sua própria conta já recebem o papel 'owner'
-- automaticamente via ensureUserEstablishment() e já possuem acesso completo.
-- Execute este script no Supabase SQL Editor apenas se você tiver membros
-- secundários ('manager' ou 'staff') em establishment_members e quiser que
-- qualquer membro do mesmo estabelecimento possa cadastrar/editar/excluir
-- produtos, estoque, clientes, pedidos, pagamentos, despesas e configurações.
--
-- O isolamento multi-tenant por establishment_id permanece 100% ativo.
-- ============================================================================

-- 1. Triggers operacionais sem bloqueio por staff (mantendo integridade financeira e de estoque)
create or replace function public.protect_inventory_limits()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  return new;
end;
$$;

create or replace function public.validate_order_amounts()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' and pg_trigger_depth() = 1 then
    new.paid_amount := 0;
  elsif tg_op = 'UPDATE' and pg_trigger_depth() = 1 then
    if new.paid_amount is distinct from old.paid_amount then
      raise exception 'O valor pago do pedido é calculado automaticamente pelos registros da tabela payments.';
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

create or replace function public.populate_order_item_snapshot()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_product record;
begin
  if tg_op = 'UPDATE' and new.order_id is distinct from old.order_id then
    raise exception 'Não é permitido transferir um item para outro pedido após a criação.';
  end if;

  select p.name, p.sale_price, p.cost_price
  into v_product
  from public.products p
  where p.id = new.product_id
    and p.establishment_id = new.establishment_id;

  if not found then
    raise exception 'Produto não pertence ao mesmo estabelecimento do pedido.';
  end if;

  if tg_op = 'INSERT' then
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

  return new;
end;
$$;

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

-- 2. Políticas RLS unificadas para qualquer membro autenticado do mesmo estabelecimento
-- Establishments (membros também podem atualizar nome do estabelecimento vinculado)
drop policy if exists "establishments_update_owner" on public.establishments;
create policy "establishments_update_owner" on public.establishments
  for update to authenticated
  using (public.is_establishment_member(id))
  with check (public.is_establishment_member(id));

-- Settings
drop policy if exists "settings_isolation_insert" on public.establishment_settings;
create policy "settings_isolation_insert" on public.establishment_settings
  for insert to authenticated
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "settings_isolation_update" on public.establishment_settings;
create policy "settings_isolation_update" on public.establishment_settings
  for update to authenticated
  using (public.is_establishment_member(establishment_id))
  with check (public.is_establishment_member(establishment_id));

-- Customers
drop policy if exists "customers_isolation_delete" on public.customers;
create policy "customers_isolation_delete" on public.customers
  for delete to authenticated
  using (public.is_establishment_member(establishment_id));

-- Products
drop policy if exists "products_isolation_insert" on public.products;
create policy "products_isolation_insert" on public.products
  for insert to authenticated
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "products_isolation_update" on public.products;
create policy "products_isolation_update" on public.products
  for update to authenticated
  using (public.is_establishment_member(establishment_id))
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "products_isolation_delete" on public.products;
create policy "products_isolation_delete" on public.products
  for delete to authenticated
  using (public.is_establishment_member(establishment_id));

-- Inventory Items
drop policy if exists "inventory_isolation_insert" on public.inventory_items;
create policy "inventory_isolation_insert" on public.inventory_items
  for insert to authenticated
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "inventory_isolation_delete" on public.inventory_items;
create policy "inventory_isolation_delete" on public.inventory_items
  for delete to authenticated
  using (public.is_establishment_member(establishment_id));

-- Orders
drop policy if exists "orders_isolation_delete" on public.orders;
create policy "orders_isolation_delete" on public.orders
  for delete to authenticated
  using (public.is_establishment_member(establishment_id));

-- Order Items
drop policy if exists "order_items_isolation_delete" on public.order_items;
create policy "order_items_isolation_delete" on public.order_items
  for delete to authenticated
  using (public.is_establishment_member(establishment_id));

-- Payments
drop policy if exists "payments_isolation_insert" on public.payments;
create policy "payments_isolation_insert" on public.payments
  for insert to authenticated
  with check (
    auth.uid() is not null
    and recorded_by = auth.uid()
    and public.is_establishment_member(establishment_id)
  );

drop policy if exists "payments_isolation_update" on public.payments;
create policy "payments_isolation_update" on public.payments
  for update to authenticated
  using (public.is_establishment_member(establishment_id))
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "payments_isolation_delete" on public.payments;
create policy "payments_isolation_delete" on public.payments
  for delete to authenticated
  using (public.is_establishment_member(establishment_id));

-- Expenses
drop policy if exists "expenses_isolation_select" on public.expenses;
create policy "expenses_isolation_select" on public.expenses
  for select to authenticated
  using (public.is_establishment_member(establishment_id));

drop policy if exists "expenses_isolation_insert" on public.expenses;
create policy "expenses_isolation_insert" on public.expenses
  for insert to authenticated
  with check (
    auth.uid() is not null
    and public.is_establishment_member(establishment_id)
    and recorded_by = auth.uid()
  );

drop policy if exists "expenses_isolation_update" on public.expenses;
create policy "expenses_isolation_update" on public.expenses
  for update to authenticated
  using (public.is_establishment_member(establishment_id))
  with check (public.is_establishment_member(establishment_id));

drop policy if exists "expenses_isolation_delete" on public.expenses;
create policy "expenses_isolation_delete" on public.expenses
  for delete to authenticated
  using (public.is_establishment_member(establishment_id));

-- Production Tasks & Deliveries
drop policy if exists "production_isolation_delete" on public.production_tasks;
create policy "production_isolation_delete" on public.production_tasks
  for delete to authenticated
  using (public.is_establishment_member(establishment_id));

drop policy if exists "deliveries_isolation_delete" on public.deliveries;
create policy "deliveries_isolation_delete" on public.deliveries
  for delete to authenticated
  using (public.is_establishment_member(establishment_id));
