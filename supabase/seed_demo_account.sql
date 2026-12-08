-- ============================================================================
-- ENCOMENDA FÁCIL — POPULAÇÃO IDEMPOTENTE DA CONTA DE DEMONSTRAÇÃO EXISTENTE
-- Alvo exclusivo: enzorvalerio9@gmail.com e seu estabelecimento já cadastrado.
--
-- Regras de segurança:
-- 1. Não cria usuário nem novo estabelecimento; aborta se não encontrar.
-- 2. Não altera tabelas, triggers, views nem políticas RLS.
-- 3. Não altera nenhum outro usuário ou estabelecimento.
-- 4. Pode ser executado mais de uma vez sem duplicar registros (idempotente).
-- ============================================================================

do $$
declare
  v_target_email constant text := 'enzorvalerio9@gmail.com';
  v_user_id uuid;
  v_establishment_id uuid;
  v_today date := current_date;

  -- Clientes
  v_cust_mariana uuid;
  v_cust_carlos uuid;
  v_cust_fernanda uuid;
  v_cust_beatriz uuid;
  v_cust_rafael uuid;
  v_cust_juliana uuid;

  -- Produtos
  v_prod_red_velvet uuid;
  v_prod_brigadeiro uuid;
  v_prod_cx_brigadeiros uuid;
  v_prod_banoffee uuid;
  v_prod_kit_salgados uuid;
  v_prod_choc_belga uuid;
  v_prod_manteiga uuid;
  v_prod_caixa_kraft uuid;

  -- Pedidos
  v_order_id uuid;
begin
  select u.id
  into v_user_id
  from auth.users u
  where lower(trim(u.email)) = lower(v_target_email)
  limit 1;

  if v_user_id is null then
    raise exception 'Conta ou estabelecimento de demonstração não encontrado para % (usuário ausente em auth.users).', v_target_email;
  end if;

  select e.id
  into v_establishment_id
  from public.establishments e
  where e.owner_id = v_user_id
  order by e.created_at asc
  limit 1;

  if v_establishment_id is null then
    select m.establishment_id
    into v_establishment_id
    from public.establishment_members m
    where m.user_id = v_user_id
    order by m.created_at asc
    limit 1;
  end if;

  if v_establishment_id is null then
    raise exception 'Conta ou estabelecimento de demonstração não encontrado para % (user_id: %). Operação abortada sem criar nova loja.', v_target_email, v_user_id;
  end if;

  -- --------------------------------------------------------------------------
  -- 1. CLIENTES (6)
  -- --------------------------------------------------------------------------
  select c.id into v_cust_mariana from public.customers c
  where c.establishment_id = v_establishment_id and lower(trim(c.name)) = lower('Mariana Albuquerque') limit 1;
  if v_cust_mariana is null then
    insert into public.customers (establishment_id, name, initials, phone, email, since_label)
    values (v_establishment_id, 'Mariana Albuquerque', 'MA', '(11) 98412-3310', 'mariana.albuquerque@exemplo.com', 'Cliente desde jan. de 2026')
    returning id into v_cust_mariana;
  end if;

  select c.id into v_cust_carlos from public.customers c
  where c.establishment_id = v_establishment_id and lower(trim(c.name)) = lower('Carlos Eduardo Nogueira') limit 1;
  if v_cust_carlos is null then
    insert into public.customers (establishment_id, name, initials, phone, email, since_label)
    values (v_establishment_id, 'Carlos Eduardo Nogueira', 'CN', '(11) 97234-8821', 'carlos.nogueira@exemplo.com', 'Cliente desde fev. de 2026')
    returning id into v_cust_carlos;
  end if;

  select c.id into v_cust_fernanda from public.customers c
  where c.establishment_id = v_establishment_id and lower(trim(c.name)) = lower('Fernanda Ribeiro Costa') limit 1;
  if v_cust_fernanda is null then
    insert into public.customers (establishment_id, name, initials, phone, email, since_label)
    values (v_establishment_id, 'Fernanda Ribeiro Costa', 'FR', '(11) 99105-4490', 'fernanda.ribeiro@exemplo.com', 'Cliente desde mar. de 2026')
    returning id into v_cust_fernanda;
  end if;

  select c.id into v_cust_beatriz from public.customers c
  where c.establishment_id = v_establishment_id and lower(trim(c.name)) = lower('Beatriz Santana Lima') limit 1;
  if v_cust_beatriz is null then
    insert into public.customers (establishment_id, name, initials, phone, email, since_label)
    values (v_establishment_id, 'Beatriz Santana Lima', 'BS', '(11) 96340-1188', 'beatriz.lima@exemplo.com', 'Cliente desde abr. de 2026')
    returning id into v_cust_beatriz;
  end if;

  select c.id into v_cust_rafael from public.customers c
  where c.establishment_id = v_establishment_id and lower(trim(c.name)) = lower('Rafael Moreira Pinto') limit 1;
  if v_cust_rafael is null then
    insert into public.customers (establishment_id, name, initials, phone, email, since_label)
    values (v_establishment_id, 'Rafael Moreira Pinto', 'RM', '(11) 98871-6502', 'rafael.pinto@exemplo.com', 'Cliente desde mai. de 2026')
    returning id into v_cust_rafael;
  end if;

  select c.id into v_cust_juliana from public.customers c
  where c.establishment_id = v_establishment_id and lower(trim(c.name)) = lower('Juliana Tavares Mendes') limit 1;
  if v_cust_juliana is null then
    insert into public.customers (establishment_id, name, initials, phone, email, since_label)
    values (v_establishment_id, 'Juliana Tavares Mendes', 'JT', '(11) 99450-7714', 'juliana.mendes@exemplo.com', 'Cliente desde jun. de 2026')
    returning id into v_cust_juliana;
  end if;

  -- --------------------------------------------------------------------------
  -- 2. PRODUTOS E ESTOQUE (8 — cobrindo ok, low, critical e overstock)
  -- --------------------------------------------------------------------------
  select p.id into v_prod_red_velvet from public.products p
  where p.establishment_id = v_establishment_id and lower(trim(p.name)) = lower('Bolo Red Velvet 2kg') limit 1;
  if v_prod_red_velvet is null then
    insert into public.products (establishment_id, name, category, unit, cost_price, sale_price, active)
    values (v_establishment_id, 'Bolo Red Velvet 2kg', 'Bolos', 'un.', 68.00, 185.00, true)
    returning id into v_prod_red_velvet;
    insert into public.inventory_items (establishment_id, product_id, quantity, min_quantity, max_quantity)
    values (v_establishment_id, v_prod_red_velvet, 6, 2, 10)
    on conflict (product_id) do nothing;
  end if;

  select p.id into v_prod_brigadeiro from public.products p
  where p.establishment_id = v_establishment_id and lower(trim(p.name)) = lower('Bolo Brigadeiro Belga 1,5kg') limit 1;
  if v_prod_brigadeiro is null then
    insert into public.products (establishment_id, name, category, unit, cost_price, sale_price, active)
    values (v_establishment_id, 'Bolo Brigadeiro Belga 1,5kg', 'Bolos', 'un.', 54.00, 150.00, true)
    returning id into v_prod_brigadeiro;
    insert into public.inventory_items (establishment_id, product_id, quantity, min_quantity, max_quantity)
    values (v_establishment_id, v_prod_brigadeiro, 5, 2, 10)
    on conflict (product_id) do nothing;
  end if;

  select p.id into v_prod_cx_brigadeiros from public.products p
  where p.establishment_id = v_establishment_id and lower(trim(p.name)) = lower('Caixa com 50 Brigadeiros Gourmet') limit 1;
  if v_prod_cx_brigadeiros is null then
    insert into public.products (establishment_id, name, category, unit, cost_price, sale_price, active)
    values (v_establishment_id, 'Caixa com 50 Brigadeiros Gourmet', 'Doces', 'cx.', 48.00, 130.00, true)
    returning id into v_prod_cx_brigadeiros;
    insert into public.inventory_items (establishment_id, product_id, quantity, min_quantity, max_quantity)
    values (v_establishment_id, v_prod_cx_brigadeiros, 8, 3, 15)
    on conflict (product_id) do nothing;
  end if;

  select p.id into v_prod_banoffee from public.products p
  where p.establishment_id = v_establishment_id and lower(trim(p.name)) = lower('Torta Banoffee Artesanal') limit 1;
  if v_prod_banoffee is null then
    insert into public.products (establishment_id, name, category, unit, cost_price, sale_price, active)
    values (v_establishment_id, 'Torta Banoffee Artesanal', 'Tortas', 'un.', 42.00, 120.00, true)
    returning id into v_prod_banoffee;
    insert into public.inventory_items (establishment_id, product_id, quantity, min_quantity, max_quantity)
    values (v_establishment_id, v_prod_banoffee, 2, 3, 8)
    on conflict (product_id) do nothing;
  end if;

  select p.id into v_prod_kit_salgados from public.products p
  where p.establishment_id = v_establishment_id and lower(trim(p.name)) = lower('Kit Festa 100 Salgados Finos') limit 1;
  if v_prod_kit_salgados is null then
    insert into public.products (establishment_id, name, category, unit, cost_price, sale_price, active)
    values (v_establishment_id, 'Kit Festa 100 Salgados Finos', 'Salgados', 'kit', 65.00, 175.00, true)
    returning id into v_prod_kit_salgados;
    insert into public.inventory_items (establishment_id, product_id, quantity, min_quantity, max_quantity)
    values (v_establishment_id, v_prod_kit_salgados, 4, 2, 8)
    on conflict (product_id) do nothing;
  end if;

  select p.id into v_prod_choc_belga from public.products p
  where p.establishment_id = v_establishment_id and lower(trim(p.name)) = lower('Chocolate Belga 70% Callebaut') limit 1;
  if v_prod_choc_belga is null then
    insert into public.products (establishment_id, name, category, unit, cost_price, sale_price, active)
    values (v_establishment_id, 'Chocolate Belga 70% Callebaut', 'Insumos', 'kg', 92.00, 0.00, false)
    returning id into v_prod_choc_belga;
    insert into public.inventory_items (establishment_id, product_id, quantity, min_quantity, max_quantity)
    values (v_establishment_id, v_prod_choc_belga, 1.5, 4, 12)
    on conflict (product_id) do nothing;
  end if;

  select p.id into v_prod_manteiga from public.products p
  where p.establishment_id = v_establishment_id and lower(trim(p.name)) = lower('Manteiga Extra sem Sal') limit 1;
  if v_prod_manteiga is null then
    insert into public.products (establishment_id, name, category, unit, cost_price, sale_price, active)
    values (v_establishment_id, 'Manteiga Extra sem Sal', 'Insumos', 'kg', 38.00, 0.00, false)
    returning id into v_prod_manteiga;
    insert into public.inventory_items (establishment_id, product_id, quantity, min_quantity, max_quantity)
    values (v_establishment_id, v_prod_manteiga, 3, 4, 10)
    on conflict (product_id) do nothing;
  end if;

  select p.id into v_prod_caixa_kraft from public.products p
  where p.establishment_id = v_establishment_id and lower(trim(p.name)) = lower('Caixa Alta Kraft c/ Visor 25cm') limit 1;
  if v_prod_caixa_kraft is null then
    insert into public.products (establishment_id, name, category, unit, cost_price, sale_price, active)
    values (v_establishment_id, 'Caixa Alta Kraft c/ Visor 25cm', 'Embalagens', 'un.', 6.50, 0.00, false)
    returning id into v_prod_caixa_kraft;
    insert into public.inventory_items (establishment_id, product_id, quantity, min_quantity, max_quantity)
    values (v_establishment_id, v_prod_caixa_kraft, 48, 10, 40)
    on conflict (product_id) do nothing;
  end if;

  -- --------------------------------------------------------------------------
  -- 3. PEDIDOS (EF-1001 .. EF-1010), ITENS, PAGAMENTOS, PRODUÇÃO E ENTREGAS
  -- --------------------------------------------------------------------------

  -- EF-1001
  select o.id into v_order_id from public.orders o
  where o.establishment_id = v_establishment_id and o.code = 'EF-1001' limit 1;
  if v_order_id is null then
    insert into public.orders (establishment_id, customer_id, code, customer_name, item_summary, delivery_date, delivery_time, amount, status, notes)
    values (v_establishment_id, v_cust_mariana, 'EF-1001', 'Mariana Albuquerque', '1x Bolo Red Velvet 2kg, 1x Caixa com 50 Brigadeiros Gourmet', v_today - 9, '14:00', 0, 'Entregue', 'Topo simples com frutas vermelhas e plaquinha Parabéns.')
    returning id into v_order_id;

    insert into public.order_items (establishment_id, order_id, product_id, quantity, notes)
    values
      (v_establishment_id, v_order_id, v_prod_red_velvet, 1, 'Recheio cream cheese clássico'),
      (v_establishment_id, v_order_id, v_prod_cx_brigadeiros, 1, '25 ao leite e 25 meio amargo');

    insert into public.payments (establishment_id, order_id, amount, payment_method, payment_date, status, notes, recorded_by)
    values (v_establishment_id, v_order_id, 315.00, 'Pix', (v_today - 9)::timestamptz + interval '12 hours', 'Pago', 'Quitação integral via Pix na confirmação', v_user_id);

    insert into public.production_tasks (establishment_id, order_id, stage, scheduled_date, scheduled_time, notes)
    values (v_establishment_id, v_order_id, 'Concluído', v_today - 9, '14:00', 'Topo simples com frutas vermelhas e plaquinha Parabéns.')
    on conflict (order_id) do nothing;

    insert into public.deliveries (establishment_id, order_id, scheduled_date, scheduled_time, address, status, dispatched_at, delivered_at)
    values (v_establishment_id, v_order_id, v_today - 9, '14:00', 'Rua das Amêndoas, 420 - Jardins', 'Entregue', (v_today - 9)::timestamptz + interval '13 hours', (v_today - 9)::timestamptz + interval '14 hours')
    on conflict (order_id) do nothing;
  end if;

  -- EF-1002
  select o.id into v_order_id from public.orders o
  where o.establishment_id = v_establishment_id and o.code = 'EF-1002' limit 1;
  if v_order_id is null then
    insert into public.orders (establishment_id, customer_id, code, customer_name, item_summary, delivery_date, delivery_time, amount, status, notes)
    values (v_establishment_id, v_cust_carlos, 'EF-1002', 'Carlos Eduardo Nogueira', '1x Bolo Brigadeiro Belga 1,5kg, 1x Kit Festa 100 Salgados Finos', v_today - 6, '16:00', 0, 'Entregue', 'Evento corporativo — entregar na recepção com nota.')
    returning id into v_order_id;

    insert into public.order_items (establishment_id, order_id, product_id, quantity, notes)
    values
      (v_establishment_id, v_order_id, v_prod_brigadeiro, 1, null),
      (v_establishment_id, v_order_id, v_prod_kit_salgados, 1, 'Assados e fritos variados');

    insert into public.payments (establishment_id, order_id, amount, payment_method, payment_date, status, notes, recorded_by)
    values (v_establishment_id, v_order_id, 325.00, 'Cartão de crédito', (v_today - 6)::timestamptz + interval '12 hours', 'Pago', 'Pagamento completo em 2x no cartão', v_user_id);

    insert into public.production_tasks (establishment_id, order_id, stage, scheduled_date, scheduled_time, notes)
    values (v_establishment_id, v_order_id, 'Concluído', v_today - 6, '16:00', 'Evento corporativo — entregar na recepção com nota.')
    on conflict (order_id) do nothing;

    insert into public.deliveries (establishment_id, order_id, scheduled_date, scheduled_time, address, status, dispatched_at, delivered_at)
    values (v_establishment_id, v_order_id, v_today - 6, '16:00', 'Av. Paulista, 1850, Conj. 92 - Bela Vista', 'Entregue', (v_today - 6)::timestamptz + interval '15 hours', (v_today - 6)::timestamptz + interval '16 hours')
    on conflict (order_id) do nothing;
  end if;

  -- EF-1003
  select o.id into v_order_id from public.orders o
  where o.establishment_id = v_establishment_id and o.code = 'EF-1003' limit 1;
  if v_order_id is null then
    insert into public.orders (establishment_id, customer_id, code, customer_name, item_summary, delivery_date, delivery_time, amount, status, notes)
    values (v_establishment_id, v_cust_fernanda, 'EF-1003', 'Fernanda Ribeiro Costa', '1x Torta Banoffee Artesanal', v_today - 4, '11:00', 0, 'Entregue', 'Pouca canela na finalização.')
    returning id into v_order_id;

    insert into public.order_items (establishment_id, order_id, product_id, quantity, notes)
    values (v_establishment_id, v_order_id, v_prod_banoffee, 1, null);

    insert into public.payments (establishment_id, order_id, amount, payment_method, payment_date, status, notes, recorded_by)
    values (v_establishment_id, v_order_id, 120.00, 'Pix', (v_today - 4)::timestamptz + interval '11 hours', 'Pago', 'Pago na entrega', v_user_id);

    insert into public.production_tasks (establishment_id, order_id, stage, scheduled_date, scheduled_time, notes)
    values (v_establishment_id, v_order_id, 'Concluído', v_today - 4, '11:00', 'Pouca canela na finalização.')
    on conflict (order_id) do nothing;

    insert into public.deliveries (establishment_id, order_id, scheduled_date, scheduled_time, address, status, dispatched_at, delivered_at)
    values (v_establishment_id, v_order_id, v_today - 4, '11:00', 'Rua Harmonia, 715 - Vila Madalena', 'Entregue', (v_today - 4)::timestamptz + interval '10 hours', (v_today - 4)::timestamptz + interval '11 hours')
    on conflict (order_id) do nothing;
  end if;

  -- EF-1004
  select o.id into v_order_id from public.orders o
  where o.establishment_id = v_establishment_id and o.code = 'EF-1004' limit 1;
  if v_order_id is null then
    insert into public.orders (establishment_id, customer_id, code, customer_name, item_summary, delivery_date, delivery_time, amount, status, notes)
    values (v_establishment_id, v_cust_beatriz, 'EF-1004', 'Beatriz Santana Lima', '1x Bolo Red Velvet 2kg', v_today, '09:30', 0, 'Pronto', 'Portaria autorizada para recebimento.')
    returning id into v_order_id;

    insert into public.order_items (establishment_id, order_id, product_id, quantity, notes)
    values (v_establishment_id, v_order_id, v_prod_red_velvet, 1, null);

    insert into public.payments (establishment_id, order_id, amount, payment_method, payment_date, status, notes, recorded_by)
    values
      (v_establishment_id, v_order_id, 100.00, 'Pix', (v_today - 2)::timestamptz + interval '12 hours', 'Pago', 'Sinal de reserva (54%)', v_user_id),
      (v_establishment_id, v_order_id, 85.00, 'Dinheiro', v_today::timestamptz + interval '12 hours', 'Pendente', 'Saldo restante na entrega', v_user_id);

    insert into public.production_tasks (establishment_id, order_id, stage, scheduled_date, scheduled_time, notes)
    values (v_establishment_id, v_order_id, 'Prontos', v_today, '09:30', 'Portaria autorizada para recebimento.')
    on conflict (order_id) do nothing;

    insert into public.deliveries (establishment_id, order_id, scheduled_date, scheduled_time, address, status, dispatched_at, delivered_at)
    values (v_establishment_id, v_order_id, v_today, '09:30', 'Alameda Lorena, 910, Apto 64 - Jardins', 'Em rota', now(), null)
    on conflict (order_id) do nothing;
  end if;

  -- EF-1005
  select o.id into v_order_id from public.orders o
  where o.establishment_id = v_establishment_id and o.code = 'EF-1005' limit 1;
  if v_order_id is null then
    insert into public.orders (establishment_id, customer_id, code, customer_name, item_summary, delivery_date, delivery_time, amount, status, notes)
    values (v_establishment_id, v_cust_rafael, 'EF-1005', 'Rafael Moreira Pinto', '2x Caixa com 50 Brigadeiros Gourmet', v_today, '15:00', 0, 'Pronto', 'Caixas com laço dourado para presente.')
    returning id into v_order_id;

    insert into public.order_items (establishment_id, order_id, product_id, quantity, notes)
    values (v_establishment_id, v_order_id, v_prod_cx_brigadeiros, 2, null);

    insert into public.payments (establishment_id, order_id, amount, payment_method, payment_date, status, notes, recorded_by)
    values (v_establishment_id, v_order_id, 260.00, 'Transferência', (v_today - 1)::timestamptz + interval '12 hours', 'Pago', 'Transferência antecipada confirmada', v_user_id);

    insert into public.production_tasks (establishment_id, order_id, stage, scheduled_date, scheduled_time, notes)
    values (v_establishment_id, v_order_id, 'Prontos', v_today, '15:00', 'Caixas com laço dourado para presente.')
    on conflict (order_id) do nothing;

    insert into public.deliveries (establishment_id, order_id, scheduled_date, scheduled_time, address, status, dispatched_at, delivered_at)
    values (v_establishment_id, v_order_id, v_today, '15:00', 'Rua Joaquim Antunes, 330 - Pinheiros', 'Agendada', null, null)
    on conflict (order_id) do nothing;
  end if;

  -- EF-1006
  select o.id into v_order_id from public.orders o
  where o.establishment_id = v_establishment_id and o.code = 'EF-1006' limit 1;
  if v_order_id is null then
    insert into public.orders (establishment_id, customer_id, code, customer_name, item_summary, delivery_date, delivery_time, amount, status, notes)
    values (v_establishment_id, v_cust_juliana, 'EF-1006', 'Juliana Tavares Mendes', '1x Bolo Brigadeiro Belga 1,5kg', v_today, '17:30', 0, 'Pronto', 'Entrega cancelada a pedido da cliente; retirada na loja.')
    returning id into v_order_id;

    insert into public.order_items (establishment_id, order_id, product_id, quantity, notes)
    values (v_establishment_id, v_order_id, v_prod_brigadeiro, 1, null);

    insert into public.payments (establishment_id, order_id, amount, payment_method, payment_date, status, notes, recorded_by)
    values
      (v_establishment_id, v_order_id, 75.00, 'Cartão de débito', (v_today - 1)::timestamptz + interval '12 hours', 'Pago', 'Sinal de 50% pago no balcão', v_user_id),
      (v_establishment_id, v_order_id, 75.00, 'Pix', v_today::timestamptz + interval '12 hours', 'Pendente', 'Cobrar saldo restante na retirada', v_user_id);

    insert into public.production_tasks (establishment_id, order_id, stage, scheduled_date, scheduled_time, notes)
    values (v_establishment_id, v_order_id, 'Prontos', v_today, '17:30', 'Entrega cancelada a pedido da cliente; retirada na loja.')
    on conflict (order_id) do nothing;

    insert into public.deliveries (establishment_id, order_id, scheduled_date, scheduled_time, address, status, dispatched_at, delivered_at)
    values (v_establishment_id, v_order_id, v_today, '17:30', 'Av. Brig. Faria Lima, 2400 - Itaim Bibi', 'Cancelada', null, null)
    on conflict (order_id) do nothing;
  end if;

  -- EF-1007
  select o.id into v_order_id from public.orders o
  where o.establishment_id = v_establishment_id and o.code = 'EF-1007' limit 1;
  if v_order_id is null then
    insert into public.orders (establishment_id, customer_id, code, customer_name, item_summary, delivery_date, delivery_time, amount, status, notes)
    values (v_establishment_id, v_cust_mariana, 'EF-1007', 'Mariana Albuquerque', '1x Kit Festa 100 Salgados Finos, 1x Torta Banoffee Artesanal', v_today + 1, '10:00', 0, 'Em produção', 'Aniversário infantil no período da tarde.')
    returning id into v_order_id;

    insert into public.order_items (establishment_id, order_id, product_id, quantity, notes)
    values
      (v_establishment_id, v_order_id, v_prod_kit_salgados, 1, null),
      (v_establishment_id, v_order_id, v_prod_banoffee, 1, null);

    insert into public.payments (establishment_id, order_id, amount, payment_method, payment_date, status, notes, recorded_by)
    values
      (v_establishment_id, v_order_id, 150.00, 'Pix', (v_today - 1)::timestamptz + interval '12 hours', 'Pago', 'Entrada via Pix', v_user_id),
      (v_establishment_id, v_order_id, 145.00, 'Cartão de crédito', (v_today + 1)::timestamptz + interval '12 hours', 'Pendente', 'Restante combinado para o dia da entrega', v_user_id);

    insert into public.production_tasks (establishment_id, order_id, stage, scheduled_date, scheduled_time, notes)
    values (v_establishment_id, v_order_id, 'Em produção', v_today + 1, '10:00', 'Aniversário infantil no período da tarde.')
    on conflict (order_id) do nothing;

    insert into public.deliveries (establishment_id, order_id, scheduled_date, scheduled_time, address, status, dispatched_at, delivered_at)
    values (v_establishment_id, v_order_id, v_today + 1, '10:00', 'Rua das Amêndoas, 420 - Jardins', 'Agendada', null, null)
    on conflict (order_id) do nothing;
  end if;

  -- EF-1008
  select o.id into v_order_id from public.orders o
  where o.establishment_id = v_establishment_id and o.code = 'EF-1008' limit 1;
  if v_order_id is null then
    insert into public.orders (establishment_id, customer_id, code, customer_name, item_summary, delivery_date, delivery_time, amount, status, notes)
    values (v_establishment_id, v_cust_carlos, 'EF-1008', 'Carlos Eduardo Nogueira', '1x Bolo Red Velvet 2kg, 1x Torta Banoffee Artesanal', v_today + 1, '14:30', 0, 'Em produção', 'Sem nozes ou castanhas por alergia.')
    returning id into v_order_id;

    insert into public.order_items (establishment_id, order_id, product_id, quantity, notes)
    values
      (v_establishment_id, v_order_id, v_prod_red_velvet, 1, 'Massa padrão sem castanhas'),
      (v_establishment_id, v_order_id, v_prod_banoffee, 1, null);

    insert into public.production_tasks (establishment_id, order_id, stage, scheduled_date, scheduled_time, notes)
    values (v_establishment_id, v_order_id, 'Em produção', v_today + 1, '14:30', 'Sem nozes ou castanhas por alergia.')
    on conflict (order_id) do nothing;

    insert into public.deliveries (establishment_id, order_id, scheduled_date, scheduled_time, address, status, dispatched_at, delivered_at)
    values (v_establishment_id, v_order_id, v_today + 1, '14:30', 'Av. Paulista, 1850, Conj. 92 - Bela Vista', 'Agendada', null, null)
    on conflict (order_id) do nothing;
  end if;

  -- EF-1009
  select o.id into v_order_id from public.orders o
  where o.establishment_id = v_establishment_id and o.code = 'EF-1009' limit 1;
  if v_order_id is null then
    insert into public.orders (establishment_id, customer_id, code, customer_name, item_summary, delivery_date, delivery_time, amount, status, notes)
    values (v_establishment_id, v_cust_fernanda, 'EF-1009', 'Fernanda Ribeiro Costa', '2x Bolo Brigadeiro Belga 1,5kg', v_today + 2, '11:00', 0, 'Confirmado', 'Separar velas douradas junto ao pedido.')
    returning id into v_order_id;

    insert into public.order_items (establishment_id, order_id, product_id, quantity, notes)
    values (v_establishment_id, v_order_id, v_prod_brigadeiro, 2, null);

    insert into public.payments (establishment_id, order_id, amount, payment_method, payment_date, status, notes, recorded_by)
    values (v_establishment_id, v_order_id, 150.00, 'Pix', v_today::timestamptz + interval '12 hours', 'Pago', 'Sinal de 50% para produção', v_user_id);

    insert into public.production_tasks (establishment_id, order_id, stage, scheduled_date, scheduled_time, notes)
    values (v_establishment_id, v_order_id, 'A preparar', v_today + 2, '11:00', 'Separar velas douradas junto ao pedido.')
    on conflict (order_id) do nothing;

    insert into public.deliveries (establishment_id, order_id, scheduled_date, scheduled_time, address, status, dispatched_at, delivered_at)
    values (v_establishment_id, v_order_id, v_today + 2, '11:00', 'Rua Harmonia, 715 - Vila Madalena', 'Agendada', null, null)
    on conflict (order_id) do nothing;
  end if;

  -- EF-1010
  select o.id into v_order_id from public.orders o
  where o.establishment_id = v_establishment_id and o.code = 'EF-1010' limit 1;
  if v_order_id is null then
    insert into public.orders (establishment_id, customer_id, code, customer_name, item_summary, delivery_date, delivery_time, amount, status, notes)
    values (v_establishment_id, v_cust_beatriz, 'EF-1010', 'Beatriz Santana Lima', '1x Kit Festa 100 Salgados Finos, 1x Caixa com 50 Brigadeiros Gourmet', v_today + 3, '16:30', 0, 'Confirmado', 'Confirmar horário com 2h de antecedência via WhatsApp.')
    returning id into v_order_id;

    insert into public.order_items (establishment_id, order_id, product_id, quantity, notes)
    values
      (v_establishment_id, v_order_id, v_prod_kit_salgados, 1, null),
      (v_establishment_id, v_order_id, v_prod_cx_brigadeiros, 1, null);

    insert into public.production_tasks (establishment_id, order_id, stage, scheduled_date, scheduled_time, notes)
    values (v_establishment_id, v_order_id, 'A preparar', v_today + 3, '16:30', 'Confirmar horário com 2h de antecedência via WhatsApp.')
    on conflict (order_id) do nothing;

    insert into public.deliveries (establishment_id, order_id, scheduled_date, scheduled_time, address, status, dispatched_at, delivered_at)
    values (v_establishment_id, v_order_id, v_today + 3, '16:30', 'Alameda Lorena, 910, Apto 64 - Jardins', 'Agendada', null, null)
    on conflict (order_id) do nothing;
  end if;

  -- --------------------------------------------------------------------------
  -- 4. DESPESAS (5)
  -- --------------------------------------------------------------------------
  if not exists (
    select 1 from public.expenses e
    where e.establishment_id = v_establishment_id
      and lower(trim(e.description)) = lower('Compra de chocolate belga e cacau em pó')
      and e.expense_date = v_today - 9
  ) then
    insert into public.expenses (establishment_id, description, category, amount, expense_date, payment_method, notes, recorded_by)
    values (v_establishment_id, 'Compra de chocolate belga e cacau em pó', 'Ingredientes', 285.00, v_today - 9, 'Pix', 'Reposição de cobertura e massa', v_user_id);
  end if;

  if not exists (
    select 1 from public.expenses e
    where e.establishment_id = v_establishment_id
      and lower(trim(e.description)) = lower('Caixas personalizadas e fitas de cetim')
      and e.expense_date = v_today - 7
  ) then
    insert into public.expenses (establishment_id, description, category, amount, expense_date, payment_method, notes, recorded_by)
    values (v_establishment_id, 'Caixas personalizadas e fitas de cetim', 'Embalagens', 164.50, v_today - 7, 'Cartão de débito', 'Embalagens para bolos altos e kits festa', v_user_id);
  end if;

  if not exists (
    select 1 from public.expenses e
    where e.establishment_id = v_establishment_id
      and lower(trim(e.description)) = lower('Recarga de gás e energia da cozinha')
      and e.expense_date = v_today - 5
  ) then
    insert into public.expenses (establishment_id, description, category, amount, expense_date, payment_method, notes, recorded_by)
    values (v_establishment_id, 'Recarga de gás e energia da cozinha', 'Energia e Gás', 190.00, v_today - 5, 'Transferência', 'Rateio mensal de forno e refrigeração', v_user_id);
  end if;

  if not exists (
    select 1 from public.expenses e
    where e.establishment_id = v_establishment_id
      and lower(trim(e.description)) = lower('Entregas parceiras da semana')
      and e.expense_date = v_today - 3
  ) then
    insert into public.expenses (establishment_id, description, category, amount, expense_date, payment_method, notes, recorded_by)
    values (v_establishment_id, 'Entregas parceiras da semana', 'Entregas', 112.00, v_today - 3, 'Pix', 'Corridas externas em horário de pico', v_user_id);
  end if;

  if not exists (
    select 1 from public.expenses e
    where e.establishment_id = v_establishment_id
      and lower(trim(e.description)) = lower('Laticínios frescos e frutas da estação')
      and e.expense_date = v_today - 1
  ) then
    insert into public.expenses (establishment_id, description, category, amount, expense_date, payment_method, notes, recorded_by)
    values (v_establishment_id, 'Laticínios frescos e frutas da estação', 'Ingredientes', 218.40, v_today - 1, 'Cartão de crédito', 'Creme de leite fresco, manteiga e morangos', v_user_id);
  end if;
end $$;
