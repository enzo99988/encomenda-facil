import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  CustomerRecord,
  Database,
  DeliveryStatus,
  OrderStatus,
  PaymentMethod,
  PaymentStatus
} from "../src/types/database";
import { addDaysIso, getLocalDateIso } from "../src/lib/analytics";
import { setSupabaseClientForTest } from "../src/lib/supabase/client";
import {
  createCustomer,
  createExpense,
  createOrder,
  createPayment,
  createProductWithInventory,
  listCustomers,
  listDeliveries,
  listExpenses,
  listOrderItems,
  listOrders,
  listPayments,
  listProductsWithInventory,
  updateDelivery,
  updateOrderStatus,
  upsertDeliveryForOrder,
  upsertProductionTaskForOrder,
  type NewOrderItemInput,
  type ProductWithInventory
} from "../src/services";

export const TARGET_DEMO_ACCOUNT_EMAIL = "enzorvalerio9@gmail.com";

export type TargetDemoResolution = {
  userId: string;
  email: string;
  establishmentId: string;
  establishmentName: string;
};

export type DemoSeedSummary = {
  establishmentId: string;
  userId: string;
  customersCreated: number;
  customersSkipped: number;
  productsCreated: number;
  productsSkipped: number;
  ordersCreated: number;
  ordersSkipped: number;
  paymentsCreated: number;
  paymentsSkipped: number;
  expensesCreated: number;
  expensesSkipped: number;
  warnings: string[];
};

type DemoCustomerSeed = {
  name: string;
  initials: string;
  phone: string;
  email: string;
  since_label: string;
};

type DemoProductSeed = {
  name: string;
  category: string;
  unit: string;
  cost_price: number;
  sale_price: number;
  quantity: number;
  min_quantity: number;
  max_quantity: number | null;
  active: boolean;
};

type DemoOrderSeed = {
  code: string;
  customerName: string;
  dayOffset: number;
  deliveryTime: string;
  status: OrderStatus;
  deliveryStatus: DeliveryStatus;
  address: string;
  notes: string;
  items: Array<{
    productName: string;
    quantity: number;
    notes?: string;
  }>;
  payments: Array<{
    amount: number;
    payment_method: PaymentMethod;
    status: PaymentStatus;
    dayOffset: number;
    notes?: string;
  }>;
};

type DemoExpenseSeed = {
  description: string;
  category: string;
  amount: number;
  dayOffset: number;
  payment_method: string;
  notes: string;
};

export const DEMO_CUSTOMERS_SEED: DemoCustomerSeed[] = [
  {
    name: "Mariana Albuquerque",
    initials: "MA",
    phone: "(11) 98412-3310",
    email: "mariana.albuquerque@exemplo.com",
    since_label: "Cliente desde jan. de 2026"
  },
  {
    name: "Carlos Eduardo Nogueira",
    initials: "CN",
    phone: "(11) 97234-8821",
    email: "carlos.nogueira@exemplo.com",
    since_label: "Cliente desde fev. de 2026"
  },
  {
    name: "Fernanda Ribeiro Costa",
    initials: "FR",
    phone: "(11) 99105-4490",
    email: "fernanda.ribeiro@exemplo.com",
    since_label: "Cliente desde mar. de 2026"
  },
  {
    name: "Beatriz Santana Lima",
    initials: "BS",
    phone: "(11) 96340-1188",
    email: "beatriz.lima@exemplo.com",
    since_label: "Cliente desde abr. de 2026"
  },
  {
    name: "Rafael Moreira Pinto",
    initials: "RM",
    phone: "(11) 98871-6502",
    email: "rafael.pinto@exemplo.com",
    since_label: "Cliente desde mai. de 2026"
  },
  {
    name: "Juliana Tavares Mendes",
    initials: "JT",
    phone: "(11) 99450-7714",
    email: "juliana.mendes@exemplo.com",
    since_label: "Cliente desde jun. de 2026"
  }
];

export const DEMO_PRODUCTS_SEED: DemoProductSeed[] = [
  {
    name: "Bolo Red Velvet 2kg",
    category: "Bolos",
    unit: "un.",
    cost_price: 68,
    sale_price: 185,
    quantity: 6,
    min_quantity: 2,
    max_quantity: 10,
    active: true
  },
  {
    name: "Bolo Brigadeiro Belga 1,5kg",
    category: "Bolos",
    unit: "un.",
    cost_price: 54,
    sale_price: 150,
    quantity: 5,
    min_quantity: 2,
    max_quantity: 10,
    active: true
  },
  {
    name: "Caixa com 50 Brigadeiros Gourmet",
    category: "Doces",
    unit: "cx.",
    cost_price: 48,
    sale_price: 130,
    quantity: 8,
    min_quantity: 3,
    max_quantity: 15,
    active: true
  },
  {
    name: "Torta Banoffee Artesanal",
    category: "Tortas",
    unit: "un.",
    cost_price: 42,
    sale_price: 120,
    quantity: 2,
    min_quantity: 3,
    max_quantity: 8,
    active: true
  },
  {
    name: "Kit Festa 100 Salgados Finos",
    category: "Salgados",
    unit: "kit",
    cost_price: 65,
    sale_price: 175,
    quantity: 4,
    min_quantity: 2,
    max_quantity: 8,
    active: true
  },
  {
    name: "Chocolate Belga 70% Callebaut",
    category: "Insumos",
    unit: "kg",
    cost_price: 92,
    sale_price: 0,
    quantity: 1.5,
    min_quantity: 4,
    max_quantity: 12,
    active: false
  },
  {
    name: "Manteiga Extra sem Sal",
    category: "Insumos",
    unit: "kg",
    cost_price: 38,
    sale_price: 0,
    quantity: 3,
    min_quantity: 4,
    max_quantity: 10,
    active: false
  },
  {
    name: "Caixa Alta Kraft c/ Visor 25cm",
    category: "Embalagens",
    unit: "un.",
    cost_price: 6.5,
    sale_price: 0,
    quantity: 48,
    min_quantity: 10,
    max_quantity: 40,
    active: false
  }
];

export const DEMO_ORDERS_SEED: DemoOrderSeed[] = [
  {
    code: "EF-1001",
    customerName: "Mariana Albuquerque",
    dayOffset: -9,
    deliveryTime: "14:00",
    status: "Entregue",
    deliveryStatus: "Entregue",
    address: "Rua das Amêndoas, 420 - Jardins",
    notes: "Topo simples com frutas vermelhas e plaquinha Parabéns.",
    items: [
      { productName: "Bolo Red Velvet 2kg", quantity: 1, notes: "Recheio cream cheese clássico" },
      { productName: "Caixa com 50 Brigadeiros Gourmet", quantity: 1, notes: "25 ao leite e 25 meio amargo" }
    ],
    payments: [
      {
        amount: 315,
        payment_method: "Pix",
        status: "Pago",
        dayOffset: -9,
        notes: "Quitação integral via Pix na confirmação"
      }
    ]
  },
  {
    code: "EF-1002",
    customerName: "Carlos Eduardo Nogueira",
    dayOffset: -6,
    deliveryTime: "16:00",
    status: "Entregue",
    deliveryStatus: "Entregue",
    address: "Av. Paulista, 1850, Conj. 92 - Bela Vista",
    notes: "Evento corporativo — entregar na recepção com nota.",
    items: [
      { productName: "Bolo Brigadeiro Belga 1,5kg", quantity: 1 },
      { productName: "Kit Festa 100 Salgados Finos", quantity: 1, notes: "Assados e fritos variados" }
    ],
    payments: [
      {
        amount: 325,
        payment_method: "Cartão de crédito",
        status: "Pago",
        dayOffset: -6,
        notes: "Pagamento completo em 2x no cartão"
      }
    ]
  },
  {
    code: "EF-1003",
    customerName: "Fernanda Ribeiro Costa",
    dayOffset: -4,
    deliveryTime: "11:00",
    status: "Entregue",
    deliveryStatus: "Entregue",
    address: "Rua Harmonia, 715 - Vila Madalena",
    notes: "Pouca canela na finalização.",
    items: [{ productName: "Torta Banoffee Artesanal", quantity: 1 }],
    payments: [
      {
        amount: 120,
        payment_method: "Pix",
        status: "Pago",
        dayOffset: -4,
        notes: "Pago na entrega"
      }
    ]
  },
  {
    code: "EF-1004",
    customerName: "Beatriz Santana Lima",
    dayOffset: 0,
    deliveryTime: "09:30",
    status: "Pronto",
    deliveryStatus: "Em rota",
    address: "Alameda Lorena, 910, Apto 64 - Jardins",
    notes: "Portaria autorizada para recebimento.",
    items: [{ productName: "Bolo Red Velvet 2kg", quantity: 1 }],
    payments: [
      {
        amount: 100,
        payment_method: "Pix",
        status: "Pago",
        dayOffset: -2,
        notes: "Sinal de reserva (54%)"
      },
      {
        amount: 85,
        payment_method: "Dinheiro",
        status: "Pendente",
        dayOffset: 0,
        notes: "Saldo restante na entrega"
      }
    ]
  },
  {
    code: "EF-1005",
    customerName: "Rafael Moreira Pinto",
    dayOffset: 0,
    deliveryTime: "15:00",
    status: "Pronto",
    deliveryStatus: "Agendada",
    address: "Rua Joaquim Antunes, 330 - Pinheiros",
    notes: "Caixas com laço dourado para presente.",
    items: [{ productName: "Caixa com 50 Brigadeiros Gourmet", quantity: 2 }],
    payments: [
      {
        amount: 260,
        payment_method: "Transferência",
        status: "Pago",
        dayOffset: -1,
        notes: "Transferência antecipada confirmada"
      }
    ]
  },
  {
    code: "EF-1006",
    customerName: "Juliana Tavares Mendes",
    dayOffset: 0,
    deliveryTime: "17:30",
    status: "Pronto",
    deliveryStatus: "Cancelada",
    address: "Av. Brig. Faria Lima, 2400 - Itaim Bibi",
    notes: "Entrega cancelada a pedido da cliente; retirada na loja.",
    items: [{ productName: "Bolo Brigadeiro Belga 1,5kg", quantity: 1 }],
    payments: [
      {
        amount: 75,
        payment_method: "Cartão de débito",
        status: "Pago",
        dayOffset: -1,
        notes: "Sinal de 50% pago no balcão"
      },
      {
        amount: 75,
        payment_method: "Pix",
        status: "Pendente",
        dayOffset: 0,
        notes: "Cobrar saldo restante na retirada"
      }
    ]
  },
  {
    code: "EF-1007",
    customerName: "Mariana Albuquerque",
    dayOffset: 1,
    deliveryTime: "10:00",
    status: "Em produção",
    deliveryStatus: "Agendada",
    address: "Rua das Amêndoas, 420 - Jardins",
    notes: "Aniversário infantil no período da tarde.",
    items: [
      { productName: "Kit Festa 100 Salgados Finos", quantity: 1 },
      { productName: "Torta Banoffee Artesanal", quantity: 1 }
    ],
    payments: [
      {
        amount: 150,
        payment_method: "Pix",
        status: "Pago",
        dayOffset: -1,
        notes: "Entrada via Pix"
      },
      {
        amount: 145,
        payment_method: "Cartão de crédito",
        status: "Pendente",
        dayOffset: 1,
        notes: "Restante combinado para o dia da entrega"
      }
    ]
  },
  {
    code: "EF-1008",
    customerName: "Carlos Eduardo Nogueira",
    dayOffset: 1,
    deliveryTime: "14:30",
    status: "Em produção",
    deliveryStatus: "Agendada",
    address: "Av. Paulista, 1850, Conj. 92 - Bela Vista",
    notes: "Sem nozes ou castanhas por alergia.",
    items: [
      { productName: "Bolo Red Velvet 2kg", quantity: 1, notes: "Massa padrão sem castanhas" },
      { productName: "Torta Banoffee Artesanal", quantity: 1 }
    ],
    payments: []
  },
  {
    code: "EF-1009",
    customerName: "Fernanda Ribeiro Costa",
    dayOffset: 2,
    deliveryTime: "11:00",
    status: "Confirmado",
    deliveryStatus: "Agendada",
    address: "Rua Harmonia, 715 - Vila Madalena",
    notes: "Separar velas douradas junto ao pedido.",
    items: [{ productName: "Bolo Brigadeiro Belga 1,5kg", quantity: 2 }],
    payments: [
      {
        amount: 150,
        payment_method: "Pix",
        status: "Pago",
        dayOffset: 0,
        notes: "Sinal de 50% para produção"
      }
    ]
  },
  {
    code: "EF-1010",
    customerName: "Beatriz Santana Lima",
    dayOffset: 3,
    deliveryTime: "16:30",
    status: "Confirmado",
    deliveryStatus: "Agendada",
    address: "Alameda Lorena, 910, Apto 64 - Jardins",
    notes: "Confirmar horário com 2h de antecedência via WhatsApp.",
    items: [
      { productName: "Kit Festa 100 Salgados Finos", quantity: 1 },
      { productName: "Caixa com 50 Brigadeiros Gourmet", quantity: 1 }
    ],
    payments: []
  }
];

export const DEMO_EXPENSES_SEED: DemoExpenseSeed[] = [
  {
    description: "Compra de chocolate belga e cacau em pó",
    category: "Ingredientes",
    amount: 285.0,
    dayOffset: -9,
    payment_method: "Pix",
    notes: "Reposição de cobertura e massa"
  },
  {
    description: "Caixas personalizadas e fitas de cetim",
    category: "Embalagens",
    amount: 164.5,
    dayOffset: -7,
    payment_method: "Cartão de débito",
    notes: "Embalagens para bolos altos e kits festa"
  },
  {
    description: "Recarga de gás e energia da cozinha",
    category: "Energia e Gás",
    amount: 190.0,
    dayOffset: -5,
    payment_method: "Transferência",
    notes: "Rateio mensal de forno e refrigeração"
  },
  {
    description: "Entregas parceiras da semana",
    category: "Entregas",
    amount: 112.0,
    dayOffset: -3,
    payment_method: "Pix",
    notes: "Corridas externas em horário de pico"
  },
  {
    description: "Laticínios frescos e frutas da estação",
    category: "Ingredientes",
    amount: 218.4,
    dayOffset: -1,
    payment_method: "Cartão de crédito",
    notes: "Creme de leite fresco, manteiga e morangos"
  }
];

export async function resolveTargetDemoEstablishment(
  adminClient: SupabaseClient<Database>,
  targetEmail = TARGET_DEMO_ACCOUNT_EMAIL
): Promise<{ data: TargetDemoResolution | null; error?: string }> {
  const normalizedTarget = targetEmail.trim().toLowerCase();
  let matchedUser: { id: string; email?: string | null } | null = null;

  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await adminClient.auth.admin.listUsers({
      page,
      perPage: 200
    });

    if (error) {
      return {
        data: null,
        error: `Falha ao consultar usuários no Supabase Auth: ${error.message}`
      };
    }

    const users = data?.users ?? [];
    const found = users.find(u => u.email?.trim().toLowerCase() === normalizedTarget);
    if (found) {
      matchedUser = found;
      break;
    }
    if (users.length < 200) {
      break;
    }
  }

  if (!matchedUser) {
    return {
      data: null,
      error: `Conta de demonstração não encontrada no Supabase Auth para ${targetEmail}. Nenhum usuário ou estabelecimento foi criado.`
    };
  }

  const { data: ownedEstablishment, error: ownedError } = await adminClient
    .from("establishments")
    .select("id, name")
    .eq("owner_id", matchedUser.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (ownedError) {
    return {
      data: null,
      error: `Erro ao localizar o estabelecimento do usuário ${targetEmail}: ${ownedError.message}`
    };
  }

  if (ownedEstablishment) {
    return {
      data: {
        userId: matchedUser.id,
        email: matchedUser.email ?? targetEmail,
        establishmentId: ownedEstablishment.id,
        establishmentName: ownedEstablishment.name
      }
    };
  }

  const { data: memberRow, error: memberError } = await adminClient
    .from("establishment_members")
    .select("establishment_id")
    .eq("user_id", matchedUser.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (memberError) {
    return {
      data: null,
      error: `Erro ao consultar vínculo de estabelecimento para ${targetEmail}: ${memberError.message}`
    };
  }

  if (memberRow?.establishment_id) {
    const { data: linkedEstablishment, error: linkedError } = await adminClient
      .from("establishments")
      .select("id, name")
      .eq("id", memberRow.establishment_id)
      .maybeSingle();

    if (linkedError) {
      return {
        data: null,
        error: `Erro ao carregar estabelecimento vinculado para ${targetEmail}: ${linkedError.message}`
      };
    }

    if (linkedEstablishment) {
      return {
        data: {
          userId: matchedUser.id,
          email: matchedUser.email ?? targetEmail,
          establishmentId: linkedEstablishment.id,
          establishmentName: linkedEstablishment.name
        }
      };
    }
  }

  return {
    data: null,
    error: `Nenhum estabelecimento existente encontrado para ${targetEmail} (user_id: ${matchedUser.id}). Operação abortada sem criar nova loja.`
  };
}

function buildItemSummary(
  items: Array<{ productName: string; quantity: number }>
): string {
  return items.map(item => `${item.quantity}x ${item.productName}`).join(", ");
}

export async function seedDemoEstablishmentData(
  client: SupabaseClient<Database>,
  establishmentId: string,
  userId: string,
  referenceDate = new Date()
): Promise<DemoSeedSummary> {
  const summary: DemoSeedSummary = {
    establishmentId,
    userId,
    customersCreated: 0,
    customersSkipped: 0,
    productsCreated: 0,
    productsSkipped: 0,
    ordersCreated: 0,
    ordersSkipped: 0,
    paymentsCreated: 0,
    paymentsSkipped: 0,
    expensesCreated: 0,
    expensesSkipped: 0,
    warnings: []
  };

  setSupabaseClientForTest(client);

  try {
    // 1. Clientes
    const customersRes = await listCustomers(establishmentId);
    if (customersRes.error) {
      summary.warnings.push(`Clientes (listagem): ${customersRes.error}`);
    }
    const customerMap = new Map<string, CustomerRecord>();
    for (const existing of customersRes.data) {
      customerMap.set(existing.name.trim().toLowerCase(), existing);
    }

    for (const seed of DEMO_CUSTOMERS_SEED) {
      const key = seed.name.trim().toLowerCase();
      if (customerMap.has(key)) {
        summary.customersSkipped += 1;
        continue;
      }
      const created = await createCustomer(establishmentId, seed);
      if (created.data) {
        customerMap.set(key, created.data);
        summary.customersCreated += 1;
      } else {
        summary.warnings.push(`Cliente "${seed.name}": ${created.error ?? "erro ao inserir"}`);
      }
    }

    // 2. Produtos e estoque
    const productsRes = await listProductsWithInventory(establishmentId, "owner");
    if (productsRes.error) {
      summary.warnings.push(`Produtos (listagem): ${productsRes.error}`);
    }
    const productMap = new Map<string, ProductWithInventory>();
    for (const existing of productsRes.data) {
      productMap.set(existing.product.name.trim().toLowerCase(), existing);
    }

    for (const seed of DEMO_PRODUCTS_SEED) {
      const key = seed.name.trim().toLowerCase();
      if (productMap.has(key)) {
        summary.productsSkipped += 1;
        continue;
      }
      const created = await createProductWithInventory(establishmentId, seed);
      if (created.data) {
        productMap.set(key, created.data);
        summary.productsCreated += 1;
      } else {
        summary.warnings.push(`Produto "${seed.name}": ${created.error ?? "erro ao inserir"}`);
      }
    }

    // 3. Pedidos, itens, pagamentos, produção e entregas
    const [ordersRes, orderItemsRes, paymentsRes, deliveriesRes] = await Promise.all([
      listOrders(establishmentId),
      listOrderItems(establishmentId),
      listPayments(establishmentId),
      listDeliveries(establishmentId)
    ]);

    if (ordersRes.error) summary.warnings.push(`Pedidos (listagem): ${ordersRes.error}`);
    if (paymentsRes.error) summary.warnings.push(`Pagamentos (listagem): ${paymentsRes.error}`);

    const orderByCode = new Map(ordersRes.data.map(o => [o.code.trim().toUpperCase(), o]));
    const itemsByOrderId = new Map<string, number>();
    for (const item of orderItemsRes.data) {
      itemsByOrderId.set(item.order_id, (itemsByOrderId.get(item.order_id) ?? 0) + 1);
    }
    const paymentsByOrderId = new Map<string, number>();
    for (const pay of paymentsRes.data) {
      paymentsByOrderId.set(pay.order_id, (paymentsByOrderId.get(pay.order_id) ?? 0) + 1);
    }
    const deliveryByOrderId = new Map(deliveriesRes.data.map(d => [d.order_id, d]));

    for (const seed of DEMO_ORDERS_SEED) {
      const normalizedCode = seed.code.trim().toUpperCase();
      const existingOrder = orderByCode.get(normalizedCode);

      const resolvedItems: NewOrderItemInput[] = [];
      let itemsValid = true;
      for (const itemSeed of seed.items) {
        const entry = productMap.get(itemSeed.productName.trim().toLowerCase());
        if (!entry) {
          itemsValid = false;
          summary.warnings.push(
            `Pedido ${seed.code}: produto "${itemSeed.productName}" não encontrado no catálogo.`
          );
          break;
        }
        resolvedItems.push({
          product_id: entry.product.id,
          product_name: entry.product.name,
          quantity: itemSeed.quantity,
          unit_price: entry.product.sale_price,
          unit_cost: entry.product.cost_price,
          notes: itemSeed.notes ?? null
        });
      }

      if (!itemsValid) {
        continue;
      }

      let targetOrder = existingOrder ?? null;
      const deliveryDate = addDaysIso(referenceDate, seed.dayOffset);

      if (!targetOrder) {
        const customer = customerMap.get(seed.customerName.trim().toLowerCase()) ?? null;
        const createdOrderRes = await createOrder(
          establishmentId,
          {
            code: seed.code,
            customer_id: customer?.id ?? null,
            customer_name: customer?.name ?? seed.customerName,
            item_summary: buildItemSummary(seed.items),
            delivery_date: deliveryDate,
            delivery_time: seed.deliveryTime,
            amount: 0,
            notes: seed.notes,
            address: seed.address,
            items: resolvedItems
          },
          "owner"
        );

        if (!createdOrderRes.data) {
          summary.warnings.push(
            `Pedido ${seed.code}: ${createdOrderRes.error ?? "erro ao criar pedido"}`
          );
          continue;
        }

        targetOrder = createdOrderRes.data;
        orderByCode.set(normalizedCode, targetOrder);
        itemsByOrderId.set(targetOrder.id, resolvedItems.length);
        summary.ordersCreated += 1;

        if (seed.status !== "Confirmado") {
          const statusRes = await updateOrderStatus(establishmentId, targetOrder.id, seed.status);
          if (statusRes.data) {
            targetOrder = statusRes.data;
          } else if (statusRes.error) {
            summary.warnings.push(`Pedido ${seed.code} status: ${statusRes.error}`);
          }
        }

        if (seed.deliveryStatus === "Em rota" || seed.deliveryStatus === "Cancelada") {
          let delivery = deliveryByOrderId.get(targetOrder.id);
          if (!delivery) {
            const ensureDel = await upsertDeliveryForOrder(establishmentId, {
              order_id: targetOrder.id,
              scheduled_date: targetOrder.delivery_date,
              scheduled_time: targetOrder.delivery_time,
              address: seed.address,
              status: seed.deliveryStatus
            });
            if (ensureDel.data) {
              delivery = ensureDel.data;
              deliveryByOrderId.set(targetOrder.id, delivery);
            }
          } else {
            const updDel = await updateDelivery(establishmentId, delivery.id, {
              status: seed.deliveryStatus
            });
            if (updDel.error) {
              summary.warnings.push(`Entrega ${seed.code}: ${updDel.error}`);
            }
          }
        }
      } else {
        summary.ordersSkipped += 1;
        // Garante que produção/entrega existam caso um pedido prévio não tenha tarefas vinculadas
        if (!deliveryByOrderId.has(targetOrder.id)) {
          await Promise.all([
            upsertProductionTaskForOrder(establishmentId, targetOrder),
            upsertDeliveryForOrder(establishmentId, {
              order_id: targetOrder.id,
              scheduled_date: targetOrder.delivery_date,
              scheduled_time: targetOrder.delivery_time,
              address: seed.address,
              status: seed.deliveryStatus
            })
          ]);
        }
      }

      // Garante pagamentos sem duplicar caso já existam pagamentos registrados para o pedido
      const existingPaymentCount = paymentsByOrderId.get(targetOrder.id) ?? 0;
      if (existingPaymentCount > 0) {
        summary.paymentsSkipped += seed.payments.length;
      } else {
        for (const paySeed of seed.payments) {
          const payDateIso = `${addDaysIso(referenceDate, paySeed.dayOffset)}T12:00:00.000Z`;
          const payRes = await createPayment(
            establishmentId,
            userId,
            {
              order_id: targetOrder.id,
              amount: paySeed.amount,
              payment_method: paySeed.payment_method,
              payment_date: payDateIso,
              status: paySeed.status,
              notes: paySeed.notes ?? null
            },
            "owner"
          );
          if (payRes.data) {
            summary.paymentsCreated += 1;
          } else {
            summary.warnings.push(
              `Pagamento ${seed.code}: ${payRes.error ?? "erro ao registrar pagamento"}`
            );
          }
        }
        if (seed.payments.length > 0) {
          paymentsByOrderId.set(targetOrder.id, seed.payments.length);
        }
      }
    }

    // 4. Despesas
    const expensesRes = await listExpenses(establishmentId);
    if (expensesRes.error) {
      summary.warnings.push(`Despesas (listagem): ${expensesRes.error}`);
    }
    const existingExpenseKeys = new Set(
      expensesRes.data.map(
        exp => `${exp.description.trim().toLowerCase()}::${exp.expense_date.slice(0, 10)}`
      )
    );

    for (const expSeed of DEMO_EXPENSES_SEED) {
      const expenseDate = addDaysIso(referenceDate, expSeed.dayOffset);
      const key = `${expSeed.description.trim().toLowerCase()}::${expenseDate}`;
      if (existingExpenseKeys.has(key)) {
        summary.expensesSkipped += 1;
        continue;
      }

      const createdExp = await createExpense(establishmentId, userId, {
        description: expSeed.description,
        category: expSeed.category,
        amount: expSeed.amount,
        expense_date: expenseDate,
        payment_method: expSeed.payment_method,
        notes: expSeed.notes
      });

      if (createdExp.data) {
        existingExpenseKeys.add(key);
        summary.expensesCreated += 1;
      } else {
        summary.warnings.push(
          `Despesa "${expSeed.description}": ${createdExp.error ?? "erro ao registrar"}`
        );
      }
    }

    // Garante que referenceDate hoje seja compatível (evita import não utilizado)
    void getLocalDateIso(referenceDate);

    return summary;
  } finally {
    setSupabaseClientForTest(undefined);
  }
}
