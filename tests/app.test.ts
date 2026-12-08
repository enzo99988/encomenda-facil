import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database, DeliveryRecord, ExpenseRecord, OrderRecord } from "../src/types/database";
import { setSupabaseClientForTest } from "../src/lib/supabase/client";
import {
  addDaysIso,
  computeDashboardMetrics,
  computeInventorySummary,
  computeReportMetrics,
  getLocalDateIso,
  isValidEmailFormat,
  isValidPhoneFormat,
  isValidUuid
} from "../src/lib/analytics";
import {
  resolveTargetDemoEstablishment,
  seedDemoEstablishmentData,
  TARGET_DEMO_ACCOUNT_EMAIL
} from "../scripts/seedDemoAccountLib";
import {
  createOrder,
  createPayment,
  createProductWithInventory,
  deleteCustomer,
  deleteOrder,
  listCustomers,
  listEstablishmentMembers,
  listExpenses,
  listInventoryAlerts,
  listMonthlyFinancialSummaries,
  listOrderFinancialSummaries,
  listOrders,
  listProductsWithInventory,
  parseAuthCallbackFromUrl,
  saveEstablishmentSettings,
  signUpWithEmail,
  updateDelivery,
  updateInventoryLimits,
  updateInventoryQuantity,
  updateOrder,
  updateOrderItem,
  updateOrderStatus,
  updateUserPassword,
  type ProductWithInventory
} from "../src/services";

type RecordedCall = {
  table: string;
  op: "select" | "insert" | "update" | "upsert" | "delete";
  selectColumns?: string;
  payload?: unknown;
  filters: Array<[string, string, unknown]>;
};

type SpyOptions = {
  seedByTable?: Record<string, unknown>;
  countByTable?: Record<string, number>;
  errorOnOp?: Record<string, { message: string; code?: string }>;
};

function createSpySupabaseClient(seedData: unknown = [], options: SpyOptions = {}): {
  client: SupabaseClient<Database>;
  calls: RecordedCall[];
  authCalls: Array<{ method: string; args: unknown }>;
} {
  const calls: RecordedCall[] = [];
  const authCalls: Array<{ method: string; args: unknown }> = [];

  const client = {
    from(table: string) {
      const record: RecordedCall = { table, op: "select", filters: [] };
      calls.push(record);

      const getTableData = () =>
        options.seedByTable && table in options.seedByTable ? options.seedByTable[table] : seedData;

      const getOpError = () => options.errorOnOp?.[`${table}:${record.op}`] ?? null;

      const builder: Record<string, unknown> = {
        select(cols?: string) {
          record.selectColumns = cols;
          return builder;
        },
        insert(payload: unknown) {
          record.op = "insert";
          record.payload = payload;
          return builder;
        },
        update(payload: unknown) {
          record.op = "update";
          record.payload = payload;
          return builder;
        },
        upsert(payload: unknown) {
          record.op = "upsert";
          record.payload = payload;
          return builder;
        },
        delete() {
          record.op = "delete";
          return builder;
        },
        eq(col: string, val: unknown) {
          record.filters.push(["eq", col, val]);
          return builder;
        },
        neq(col: string, val: unknown) {
          record.filters.push(["neq", col, val]);
          return builder;
        },
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        single() {
          const tableData = getTableData();
          const err = getOpError();
          return Promise.resolve({
            data: err ? null : Array.isArray(tableData) ? tableData[0] ?? {} : tableData,
            error: err
          });
        },
        maybeSingle() {
          const tableData = getTableData();
          const err = getOpError();
          return Promise.resolve({
            data: err ? null : Array.isArray(tableData) ? tableData[0] ?? null : tableData,
            error: err
          });
        },
        then(
          resolve: (val: { data: unknown; error: unknown; count?: number }) => unknown
        ) {
          const tableData = getTableData();
          const err = getOpError();
          const count = options.countByTable?.[table];
          return Promise.resolve({
            data: err ? null : tableData,
            error: err,
            ...(count !== undefined ? { count } : {})
          }).then(resolve);
        }
      };
      return builder;
    },
    rpc() {
      return Promise.resolve({ data: "owner", error: null });
    },
    auth: {
      async signUp(args: unknown) {
        authCalls.push({ method: "signUp", args });
        return { data: { user: { id: "user-new" }, session: null }, error: null };
      },
      async updateUser(args: unknown) {
        authCalls.push({ method: "updateUser", args });
        return { data: { user: { id: "user-1" } }, error: null };
      }
    }
  };

  return { client: client as unknown as SupabaseClient<Database>, calls, authCalls };
}

test("analytics: cálculos reais do Dashboard, Estoque e Relatórios", () => {
  const refDate = new Date(2026, 11, 5, 10, 0, 0); // 2026-12-05
  const todayIso = getLocalDateIso(refDate);
  const yesterdayIso = addDaysIso(refDate, -1);

  const orders: OrderRecord[] = [
    {
      id: "ord-1",
      establishment_id: "est-1",
      customer_id: "cust-1",
      code: "EF-1001",
      customer_name: "Maria",
      item_summary: "Bolo Red Velvet",
      delivery_date: todayIso,
      delivery_time: "14:00:00",
      amount: 200,
      total_cost: 70,
      paid_amount: 100,
      pending_amount: 100,
      payment_status: "Parcial",
      status: "Em produção",
      notes: null,
      created_at: todayIso,
      updated_at: todayIso
    },
    {
      id: "ord-2",
      establishment_id: "est-1",
      customer_id: "cust-2",
      code: "EF-1002",
      customer_name: "João",
      item_summary: "Caixa de doces",
      delivery_date: yesterdayIso,
      delivery_time: "09:30:00",
      amount: 100,
      total_cost: 30,
      paid_amount: 100,
      pending_amount: 0,
      payment_status: "Pago",
      status: "Entregue",
      notes: null,
      created_at: yesterdayIso,
      updated_at: yesterdayIso
    }
  ];

  const deliveries: DeliveryRecord[] = [
    {
      id: "del-1",
      establishment_id: "est-1",
      order_id: "ord-1",
      scheduled_date: todayIso,
      scheduled_time: "14:00:00",
      address: "Rua A, 10",
      status: "Agendada",
      dispatched_at: null,
      delivered_at: null,
      updated_at: todayIso
    }
  ];

  const products: ProductWithInventory[] = [
    {
      product: {
        id: "prod-1",
        establishment_id: "est-1",
        name: "Chocolate",
        category: "Insumos",
        unit: "kg",
        cost_price: 40,
        sale_price: 80,
        active: true,
        created_at: todayIso,
        updated_at: todayIso
      },
      inventory: {
        id: "inv-1",
        establishment_id: "est-1",
        product_id: "prod-1",
        quantity: 2,
        min_quantity: 3,
        max_quantity: 10,
        level: "low",
        updated_at: todayIso
      }
    },
    {
      product: {
        id: "prod-2",
        establishment_id: "est-1",
        name: "Embalagem",
        category: "Embalagens",
        unit: "un.",
        cost_price: 5,
        sale_price: 0,
        active: true,
        created_at: todayIso,
        updated_at: todayIso
      },
      inventory: {
        id: "inv-2",
        establishment_id: "est-1",
        product_id: "prod-2",
        quantity: 25,
        min_quantity: 5,
        max_quantity: 20,
        level: "overstock",
        updated_at: todayIso
      }
    }
  ];

  const expenses: ExpenseRecord[] = [
    {
      id: "exp-1",
      establishment_id: "est-1",
      description: "Gás",
      category: "Energia e Gás",
      amount: 50,
      expense_date: todayIso,
      payment_method: "Pix",
      notes: null,
      recorded_by: "user-1",
      created_at: todayIso,
      updated_at: todayIso
    }
  ];

  const invSummary = computeInventorySummary(products);
  assert.equal(invSummary.totalItems, 2);
  assert.equal(invSummary.alertItems, 2);
  assert.equal(invSummary.lowOrCriticalCount, 1);
  assert.equal(invSummary.overstockCount, 1);
  assert.equal(invSummary.stockValue, 2 * 40 + 25 * 5);

  const dash = computeDashboardMetrics(orders, deliveries, products, [], "week", refDate);
  assert.equal(dash.monthSales, 300);
  assert.equal(dash.totalOrdersCount, 2);
  assert.equal(dash.inProductionCount, 1);
  assert.equal(dash.upcomingDeliveriesCount, 1);
  assert.equal(dash.todayTotal, 1);
  assert.equal(dash.todayProduction, 1);
  assert.equal(dash.stockAlerts.length, 2);

  const rep = computeReportMetrics(orders, expenses, [], [], "30d", refDate);
  assert.equal(rep.revenue, 300);
  assert.equal(rep.received, 200);
  assert.equal(rep.pending, 100);
  assert.equal(rep.productCost, 100);
  assert.equal(rep.expensesTotal, 50);
  assert.equal(rep.netProfit, 150);
  assert.equal(rep.completedCount, 1);
  assert.equal(rep.averageTicket, 150);

  assert.equal(isValidUuid("550e8400-e29b-41d4-a716-446655440000"), true);
  assert.equal(isValidUuid("nao-eh-uuid"), false);
});

test("RBAC & isolamento: staff e tenant guards nos serviços", async () => {
  const spy = createSpySupabaseClient([{ id: "row-1", cost_price: 45, sale_price: 90 }]);
  setSupabaseClientForTest(spy.client);

  try {
    // 1. Staff tentando inserir pagamento Pendente deve ser forçado a 'Pago'
    await createPayment(
      "est-A",
      "user-staff",
      { order_id: "ord-1", amount: 50, payment_method: "Pix", status: "Pendente" },
      "staff"
    );
    const staffPayCall = spy.calls.at(-1)!;
    assert.equal(staffPayCall.table, "payments");
    assert.equal((staffPayCall.payload as Record<string, unknown>).status, "Pago");
    assert.equal((staffPayCall.payload as Record<string, unknown>).recorded_by, "user-staff");
    assert.equal((staffPayCall.payload as Record<string, unknown>).establishment_id, "est-A");

    // 2. Owner pode inserir pagamento Pendente
    await createPayment(
      "est-A",
      "user-owner",
      { order_id: "ord-1", amount: 50, payment_method: "Pix", status: "Pendente" },
      "owner"
    );
    assert.equal((spy.calls.at(-1)!.payload as Record<string, unknown>).status, "Pendente");

    // 3. updateInventoryQuantity envia apenas quantity (compatível com protect_inventory_limits para staff)
    await updateInventoryQuantity("est-A", "inv-1", 12);
    const invCall = spy.calls.at(-1)!;
    assert.deepEqual(invCall.payload, { quantity: 12 });
    assert.ok(invCall.filters.some(([op, col, val]) => op === "eq" && col === "establishment_id" && val === "est-A"));

    // 4. Staff não envia amount nem total_cost ao atualizar pedido
    await updateOrder(
      "est-A",
      "ord-1",
      { customer_name: "Ana", amount: 9999, total_cost: 1 },
      "staff"
    );
    const ordCall = spy.calls.find(c => c.table === "orders" && c.op === "update")!;
    assert.equal((ordCall.payload as Record<string, unknown>).amount, undefined);
    assert.equal((ordCall.payload as Record<string, unknown>).total_cost, undefined);
    assert.ok(ordCall.filters.some(([, col, val]) => col === "establishment_id" && val === "est-A"));

    // 5. Staff não envia unit_price nem unit_cost ao editar item
    await updateOrderItem(
      "est-A",
      "item-1",
      { quantity: 3, unit_price: 1, unit_cost: 0 },
      "staff"
    );
    const itemCall = spy.calls.at(-1)!;
    assert.equal((itemCall.payload as Record<string, unknown>).unit_price, undefined);
    assert.equal((itemCall.payload as Record<string, unknown>).unit_cost, undefined);

    // 6. listProductsWithInventory para staff omite cost_price da seleção e zera o campo
    const staffProdRes = await listProductsWithInventory("est-A", "staff");
    const staffProdQuery = spy.calls.filter(c => c.table === "products" && c.op === "select").at(-1)!;
    assert.equal(staffProdQuery.selectColumns?.includes("cost_price"), false);
    assert.equal(staffProdRes.data[0]?.product.cost_price, 0);

    // 7. Manager salva settings sem tentar atualizar tabela establishments; owner atualiza ambas
    const callsBeforeManager = spy.calls.length;
    await saveEstablishmentSettings("est-A", { shop_name: "Loja Teste" }, "manager");
    const managerTables = spy.calls.slice(callsBeforeManager).map(c => c.table);
    assert.deepEqual(managerTables, ["establishment_settings"]);

    const callsBeforeOwner = spy.calls.length;
    await saveEstablishmentSettings("est-A", { shop_name: "Loja Teste" }, "owner");
    const ownerTables = spy.calls.slice(callsBeforeOwner).map(c => c.table);
    assert.deepEqual(ownerTables, ["establishment_settings", "establishments"]);

    // 8. Todos os listadores filtram estritamente por establishment_id
    const startIdx = spy.calls.length;
    await Promise.all([
      listOrders("est-B"),
      listCustomers("est-B"),
      listProductsWithInventory("est-B"),
      listInventoryAlerts("est-B"),
      listExpenses("est-B"),
      listEstablishmentMembers("est-B"),
      listOrderFinancialSummaries("est-B"),
      listMonthlyFinancialSummaries("est-B")
    ]);
    for (const call of spy.calls.slice(startIdx)) {
      assert.ok(
        call.filters.some(([op, col, val]) => op === "eq" && col === "establishment_id" && val === "est-B"),
        `Faltou filtro establishment_id na consulta da tabela ${call.table}`
      );
    }
  } finally {
    setSupabaseClientForTest(undefined);
  }
});

test("autenticação: emailRedirectTo no cadastro, updateUserPassword e links expirados/recovery", async () => {
  const expired = parseAuthCallbackFromUrl(
    "?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired",
    ""
  );
  assert.ok(expired.errorMessage?.includes("expirou"));
  assert.equal(expired.shouldCleanUrl, true);
  assert.equal(expired.isRecovery, false);

  const recovery = parseAuthCallbackFromUrl("", "#access_token=abc&type=recovery");
  assert.equal(recovery.errorMessage, null);
  assert.equal(recovery.isRecovery, true);

  const spy = createSpySupabaseClient();
  setSupabaseClientForTest(spy.client);
  const originalWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    location: { origin: "https://encomenda-facil.vercel.app" }
  };

  try {
    await signUpWithEmail("dona@confeitaria.com", "segredo123", "Doce Sabor");
    const signUpArgs = spy.authCalls[0]?.args as {
      email: string;
      options?: { emailRedirectTo?: string; data?: { shop_name?: string } };
    };
    assert.equal(signUpArgs.options?.emailRedirectTo, "https://encomenda-facil.vercel.app");
    assert.equal(signUpArgs.options?.data?.shop_name, "Doce Sabor");

    const upd = await updateUserPassword("novaSenha123");
    assert.equal(upd.error, undefined);
    assert.deepEqual(spy.authCalls[1]?.args, { password: "novaSenha123" });
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
    setSupabaseClientForTest(undefined);
  }
});

test("pedidos: pré-validação, rollback de staff, reabertura de entrega e proteção de pagamentos", async () => {
  // 1. Pré-validação bloqueia criação de pedido se o produto não existir ou estiver inativo
  const preValSpy = createSpySupabaseClient([], {
    seedByTable: {
      products: [{ id: "prod-inativo", active: false }]
    }
  });
  setSupabaseClientForTest(preValSpy.client);
  try {
    const resInactive = await createOrder(
      "est-A",
      {
        customer_name: "Cliente Teste",
        item_summary: "1x Bolo",
        delivery_date: "2026-12-10",
        amount: 100,
        items: [{ product_id: "prod-inativo", quantity: 1 }]
      },
      "staff"
    );
    assert.ok(resInactive.error?.includes("inativo"));
    assert.equal(
      preValSpy.calls.some(c => c.table === "orders" && c.op === "insert"),
      false
    );
  } finally {
    setSupabaseClientForTest(undefined);
  }

  // 2. Se order_items falhar para staff, não tenta delete bloqueado por RLS e não cria produção/entrega
  const staffFailSpy = createSpySupabaseClient([], {
    seedByTable: {
      products: [{ id: "prod-1", active: true }],
      orders: [
        {
          id: "ord-fail",
          establishment_id: "est-A",
          code: "EF-1005",
          delivery_date: "2026-12-10",
          delivery_time: "10:00:00",
          notes: null
        }
      ]
    },
    errorOnOp: {
      "order_items:insert": { message: "Erro simulado de item" }
    }
  });
  setSupabaseClientForTest(staffFailSpy.client);
  try {
    const resStaffFail = await createOrder(
      "est-A",
      {
        customer_name: "Cliente Teste",
        item_summary: "1x Bolo",
        delivery_date: "2026-12-10",
        amount: 100,
        items: [{ product_id: "prod-1", quantity: 1 }]
      },
      "staff"
    );
    assert.equal(resStaffFail.data, null);
    assert.ok(resStaffFail.error?.includes("EF-1005"));
    assert.equal(
      staffFailSpy.calls.some(c => c.table === "orders" && c.op === "delete"),
      false
    );
    assert.equal(
      staffFailSpy.calls.some(c => c.table === "production_tasks" || c.table === "deliveries"),
      false
    );
  } finally {
    setSupabaseClientForTest(undefined);
  }

  // 3. Reabrir pedido que estava Entregue deve reabrir entrega Entregue para Agendada
  const reopenSpy = createSpySupabaseClient([{ id: "ord-1", order_id: "ord-1", status: "Pronto" }]);
  setSupabaseClientForTest(reopenSpy.client);
  try {
    await updateOrderStatus("est-A", "ord-1", "Pronto");
    const delUpdate = reopenSpy.calls.find(c => c.table === "deliveries" && c.op === "update")!;
    assert.deepEqual(delUpdate.payload, { status: "Agendada", delivered_at: null });
    assert.ok(delUpdate.filters.some(([, col, val]) => col === "status" && val === "Entregue"));

    await updateDelivery("est-A", "del-1", { status: "Agendada" });
    const ordReopen = reopenSpy.calls.filter(c => c.table === "orders" && c.op === "update").at(-1)!;
    assert.deepEqual(ordReopen.payload, { status: "Pronto" });
    assert.ok(ordReopen.filters.some(([, col, val]) => col === "status" && val === "Entregue"));
  } finally {
    setSupabaseClientForTest(undefined);
  }

  // 4. deleteOrder preserva histórico de pagamentos e recusa exclusão com mensagem clara
  const deleteGuardSpy = createSpySupabaseClient([], {
    countByTable: { payments: 2 }
  });
  setSupabaseClientForTest(deleteGuardSpy.client);
  try {
    const delRes = await deleteOrder("est-A", "ord-pago");
    assert.equal(delRes.data, false);
    assert.ok(delRes.error?.includes("pagamentos registrados"));
    assert.equal(
      deleteGuardSpy.calls.some(c => c.op === "delete"),
      false
    );
  } finally {
    setSupabaseClientForTest(undefined);
  }
});

test("validações, relatórios dinâmicos, estoque min/max, entregas canceladas, clientes e notas de item", async () => {
  // 1. Validação de e-mail e telefone
  assert.equal(isValidEmailFormat(""), true);
  assert.equal(isValidEmailFormat("contato@confeitaria.com.br"), true);
  assert.equal(isValidEmailFormat("invalido@"), false);
  assert.equal(isValidPhoneFormat(""), true);
  assert.equal(isValidPhoneFormat("(11) 99999-0000"), true);
  assert.equal(isValidPhoneFormat("1234"), false);
  assert.equal(isValidPhoneFormat("abc12345678"), false);

  // 2. Relatórios: séries dinâmicas para 7d, 30d, month e all + dailyOrders
  const refDate = new Date(2026, 11, 15, 10, 0, 0); // 2026-12-15
  const todayIso = getLocalDateIso(refDate);
  const oldIso = addDaysIso(refDate, -60);
  const sampleOrders: OrderRecord[] = [
    {
      id: "ord-a",
      establishment_id: "est-1",
      customer_id: null,
      code: "EF-2001",
      customer_name: "Ana",
      item_summary: "Torta",
      delivery_date: todayIso,
      delivery_time: "15:00:00",
      amount: 180,
      total_cost: 60,
      paid_amount: 180,
      pending_amount: 0,
      payment_status: "Pago",
      status: "Entregue",
      notes: null,
      created_at: todayIso,
      updated_at: todayIso
    },
    {
      id: "ord-b",
      establishment_id: "est-1",
      customer_id: null,
      code: "EF-2002",
      customer_name: "Bia",
      item_summary: "Doces",
      delivery_date: oldIso,
      delivery_time: "11:00:00",
      amount: 90,
      total_cost: 30,
      paid_amount: 0,
      pending_amount: 90,
      payment_status: "Pendente",
      status: "Confirmado",
      notes: null,
      created_at: oldIso,
      updated_at: oldIso
    }
  ];

  const rep7d = computeReportMetrics(sampleOrders, [], [], [], "7d", refDate);
  assert.equal(rep7d.dailyRevenue.length, 7);
  assert.equal(rep7d.dailyOrders.length, 7);
  assert.equal(rep7d.dailyOrders.at(-1)?.value, 1);

  const rep30d = computeReportMetrics(sampleOrders, [], [], [], "30d", refDate);
  assert.equal(rep30d.dailyRevenue.length, 30);
  assert.equal(rep30d.dailyOrders.length, 30);

  const repMonth = computeReportMetrics(sampleOrders, [], [], [], "month", refDate);
  assert.equal(repMonth.dailyRevenue.length, 15);

  const repAll = computeReportMetrics(sampleOrders, [], [], [], "all", refDate);
  assert.ok(repAll.dailyRevenue.length >= 2);
  assert.equal(
    repAll.dailyOrders.reduce((s, p) => s + p.value, 0),
    2
  );

  // 3. Produtos e estoque: rejeita max_quantity < min_quantity explicitamente (sem clamp silencioso)
  const invLimitSpy = createSpySupabaseClient([]);
  setSupabaseClientForTest(invLimitSpy.client);
  try {
    const createInvalid = await createProductWithInventory("est-1", {
      name: "Farinha",
      category: "Insumos",
      unit: "kg",
      cost_price: 8,
      sale_price: 0,
      quantity: 5,
      min_quantity: 10,
      max_quantity: 4
    });
    assert.equal(createInvalid.data, null);
    assert.ok(createInvalid.error?.includes("estoque máximo"));
    assert.equal(invLimitSpy.calls.length, 0);

    const updateInvalid = await updateInventoryLimits("est-1", "inv-1", {
      quantity: 5,
      min_quantity: 8,
      max_quantity: 3
    });
    assert.equal(updateInvalid.data, null);
    assert.ok(updateInvalid.error?.includes("estoque máximo"));
    assert.equal(invLimitSpy.calls.length, 0);
  } finally {
    setSupabaseClientForTest(undefined);
  }

  // 4. Entrega cancelada não altera pedido e reabertura a partir de Cancelada não força status se pedido não for Entregue
  const deliveryCancelSpy = createSpySupabaseClient([{ id: "del-9", order_id: "ord-9", status: "Cancelada" }]);
  setSupabaseClientForTest(deliveryCancelSpy.client);
  try {
    await updateDelivery("est-1", "del-9", { status: "Cancelada" });
    assert.equal(
      deliveryCancelSpy.calls.some(c => c.table === "orders" || c.table === "production_tasks"),
      false
    );

    const reopenStartIdx = deliveryCancelSpy.calls.length;
    await updateDelivery("est-1", "del-9", { status: "Agendada" });
    const ordReopenCall = deliveryCancelSpy.calls
      .slice(reopenStartIdx)
      .find(c => c.table === "orders" && c.op === "update")!;
    // Só reabre pedidos que estavam como 'Entregue'
    assert.ok(ordReopenCall.filters.some(([, col, val]) => col === "status" && val === "Entregue"));
  } finally {
    setSupabaseClientForTest(undefined);
  }

  // 5. deleteCustomer exclui apenas da tabela customers (pedidos permanecem via on delete set null)
  const customerDelSpy = createSpySupabaseClient([]);
  setSupabaseClientForTest(customerDelSpy.client);
  try {
    const delCustRes = await deleteCustomer("est-1", "cust-1");
    assert.equal(delCustRes.data, true);
    assert.equal(customerDelSpy.calls.length, 1);
    assert.equal(customerDelSpy.calls[0].table, "customers");
    assert.equal(customerDelSpy.calls[0].op, "delete");
  } finally {
    setSupabaseClientForTest(undefined);
  }

  // 6. createOrder e updateOrderItem encaminham item notes e staff continua sem unit_price/unit_cost
  const itemNotesSpy = createSpySupabaseClient([], {
    seedByTable: {
      products: [{ id: "prod-1", active: true }],
      orders: [
        {
          id: "ord-notes",
          establishment_id: "est-1",
          code: "EF-3001",
          delivery_date: "2026-12-20",
          delivery_time: "14:00:00",
          notes: null
        }
      ],
      order_items: [{ id: "item-notes", order_id: "ord-notes" }],
      production_tasks: [{ id: "task-notes", order_id: "ord-notes" }],
      deliveries: [{ id: "del-notes", order_id: "ord-notes" }]
    }
  });
  setSupabaseClientForTest(itemNotesSpy.client);
  try {
    await createOrder(
      "est-1",
      {
        customer_name: "Carla",
        item_summary: "1.5x Bolo Especial",
        delivery_date: "2026-12-20",
        amount: 0,
        items: [{ product_id: "prod-1", quantity: 1.5, notes: "Sem lactose" }]
      },
      "staff"
    );
    const itemsInsertCall = itemNotesSpy.calls.find(c => c.table === "order_items" && c.op === "insert")!;
    const insertedItems = itemsInsertCall.payload as Array<Record<string, unknown>>;
    assert.equal(insertedItems[0].quantity, 1.5);
    assert.equal(insertedItems[0].notes, "Sem lactose");
    assert.equal(insertedItems[0].unit_price, undefined);
    assert.equal(insertedItems[0].unit_cost, undefined);

    await updateOrderItem(
      "est-1",
      "item-notes",
      { quantity: 2.25, unit_price: 99, notes: "Massa de chocolate" },
      "staff"
    );
    const itemUpdateCall = itemNotesSpy.calls.find(c => c.table === "order_items" && c.op === "update")!;
    const updPayload = itemUpdateCall.payload as Record<string, unknown>;
    assert.equal(updPayload.quantity, 2.25);
    assert.equal(updPayload.notes, "Massa de chocolate");
    assert.equal(updPayload.unit_price, undefined);
  } finally {
    setSupabaseClientForTest(undefined);
  }
});

test("Supabase RLS anônimo: nenhuma tabela privada expõe dados sem sessão autenticada", async t => {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) {
    t.skip(".env.local ausente neste ambiente");
    return;
  }

  const raw = fs.readFileSync(envPath, "utf8");
  const envMap = Object.fromEntries(
    raw
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(line => line && !line.startsWith("#") && line.includes("="))
      .map(line => {
        const idx = line.indexOf("=");
        const rawVal = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, "");
        return [line.slice(0, idx).trim(), rawVal];
      })
  );

  const url = envMap.VITE_SUPABASE_URL;
  const anonKey = envMap.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    t.skip("Variáveis VITE_SUPABASE_URL/VITE_SUPABASE_ANON_KEY ausentes");
    return;
  }

  const anonClient = createClient<Database>(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  const tables: Array<keyof Database["public"]["Tables"]> = [
    "establishments",
    "establishment_members",
    "establishment_settings",
    "customers",
    "products",
    "inventory_items",
    "orders",
    "order_items",
    "payments",
    "expenses",
    "production_tasks",
    "deliveries"
  ];

  for (const table of tables) {
    const { data, error } = await anonClient.from(table).select("*").limit(5);
    assert.ok(
      error || (Array.isArray(data) && data.length === 0),
      `Tabela ${table} retornou registros para acesso anônimo!`
    );
  }

  // Verifica que funções RPC auxiliares não aceitam execução anônima (REVOKE FROM anon)
  const { error: rpcError } = await anonClient.rpc("get_establishment_role", {
    target_establishment_id: "00000000-0000-0000-0000-000000000000"
  });
  assert.ok(rpcError, "RPC get_establishment_role não deveria ser executável pelo perfil anon");
});

function createStatefulSupabaseClient(options: {
  authUsers?: Array<{ id: string; email: string }>;
  establishments?: Array<Record<string, unknown>>;
  members?: Array<Record<string, unknown>>;
}) {
  let seq = 1;
  const nextId = (prefix: string) => `${prefix}-${seq++}`;
  const tables: Record<string, Array<Record<string, unknown>>> = {
    establishments: [...(options.establishments ?? [])],
    establishment_members: [...(options.members ?? [])],
    customers: [],
    products: [],
    inventory_items: [],
    orders: [],
    order_items: [],
    payments: [],
    production_tasks: [],
    deliveries: [],
    expenses: []
  };
  const mutations: Array<{ table: string; op: string; payload: unknown }> = [];

  function computeLevel(qty: number, min: number, max: number | null): string {
    if (qty <= 0 || (min > 0 && qty <= min * 0.5)) return "critical";
    if (qty <= min) return "low";
    if (max !== null && max > 0 && qty > max) return "overstock";
    return "ok";
  }

  function applyFilters(rows: Array<Record<string, unknown>>, filters: Array<[string, string, unknown]>) {
    return rows.filter(row =>
      filters.every(([op, col, val]) => (op === "eq" ? row[col] === val : row[col] !== val))
    );
  }

  const client = {
    from(table: string) {
      let op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
      let payload: unknown = null;
      let upsertOnConflict = "id";
      const filters: Array<[string, string, unknown]> = [];
      let rowLimit: number | null = null;

      const execute = (): { data: unknown; error: null } => {
        const list = (tables[table] ??= []);

        if (op === "select") {
          const matched = applyFilters(list, filters).map(r => ({ ...r }));
          return { data: rowLimit !== null ? matched.slice(0, rowLimit) : matched, error: null };
        }

        if (op === "insert") {
          const items = Array.isArray(payload) ? payload : [payload];
          const inserted = items.map(raw => {
            const row = { ...(raw as Record<string, unknown>) };
            if (!row.id) row.id = nextId(table.slice(0, 4));
            if (table === "inventory_items") {
              row.level = computeLevel(
                Number(row.quantity ?? 0),
                Number(row.min_quantity ?? 0),
                row.max_quantity === null || row.max_quantity === undefined ? null : Number(row.max_quantity)
              );
            }
            if (table === "orders") {
              row.paid_amount ??= 0;
              row.total_cost ??= 0;
              row.payment_status ??= "Pendente";
              row.pending_amount = Number(row.amount ?? 0);
            }
            if (table === "order_items") {
              const prod = tables.products.find(p => p.id === row.product_id);
              const unitPrice = Number(row.unit_price ?? prod?.sale_price ?? 0);
              const unitCost = Number(row.unit_cost ?? prod?.cost_price ?? 0);
              const qty = Number(row.quantity ?? 1);
              row.unit_price = unitPrice;
              row.unit_cost = unitCost;
              row.subtotal = Math.round(qty * unitPrice * 100) / 100;
              row.total_cost = Math.round(qty * unitCost * 100) / 100;
            }
            list.push(row);

            if (table === "order_items") {
              const ord = tables.orders.find(o => o.id === row.order_id);
              if (ord) {
                const ordItems = tables.order_items.filter(i => i.order_id === ord.id);
                ord.amount = ordItems.reduce((s, i) => s + Number(i.subtotal ?? 0), 0);
                ord.total_cost = ordItems.reduce((s, i) => s + Number(i.total_cost ?? 0), 0);
              }
            }
            if (table === "payments" && row.status === "Pago") {
              const ord = tables.orders.find(o => o.id === row.order_id);
              if (ord) {
                const paid = tables.payments
                  .filter(p => p.order_id === ord.id && p.status === "Pago")
                  .reduce((s, p) => s + Number(p.amount ?? 0), 0);
                ord.paid_amount = paid;
                ord.payment_status = paid >= Number(ord.amount ?? 0) ? "Pago" : paid > 0 ? "Parcial" : "Pendente";
              }
            }
            return { ...row };
          });
          mutations.push({ table, op, payload });
          return { data: Array.isArray(payload) ? inserted : inserted[0], error: null };
        }

        if (op === "upsert") {
          const items = Array.isArray(payload) ? payload : [payload];
          const upserted = items.map(raw => {
            const row = { ...(raw as Record<string, unknown>) };
            const conflictVal = row[upsertOnConflict];
            const idx = conflictVal ? list.findIndex(item => item[upsertOnConflict] === conflictVal) : -1;
            if (idx >= 0) {
              list[idx] = { ...list[idx], ...row };
              return { ...list[idx] };
            }
            if (!row.id) row.id = nextId(table.slice(0, 4));
            list.push(row);
            return { ...row };
          });
          mutations.push({ table, op, payload });
          return { data: Array.isArray(payload) ? upserted : upserted[0], error: null };
        }

        if (op === "update") {
          const patch = payload as Record<string, unknown>;
          const updated: Array<Record<string, unknown>> = [];
          for (let i = 0; i < list.length; i += 1) {
            if (applyFilters([list[i]], filters).length === 1) {
              list[i] = { ...list[i], ...patch };
              updated.push({ ...list[i] });
            }
          }
          mutations.push({ table, op, payload });
          return { data: updated, error: null };
        }

        mutations.push({ table, op, payload });
        return { data: [], error: null };
      };

      const builder: Record<string, unknown> = {
        select() {
          return builder;
        },
        insert(p: unknown) {
          op = "insert";
          payload = p;
          return builder;
        },
        update(p: unknown) {
          op = "update";
          payload = p;
          return builder;
        },
        upsert(p: unknown, opts?: { onConflict?: string }) {
          op = "upsert";
          payload = p;
          if (opts?.onConflict) upsertOnConflict = opts.onConflict;
          return builder;
        },
        delete() {
          op = "delete";
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push(["eq", col, val]);
          return builder;
        },
        neq(col: string, val: unknown) {
          filters.push(["neq", col, val]);
          return builder;
        },
        order() {
          return builder;
        },
        limit(n: number) {
          rowLimit = n;
          return builder;
        },
        single() {
          const res = execute();
          const row = Array.isArray(res.data) ? res.data[0] ?? null : res.data;
          return Promise.resolve({ data: row, error: null });
        },
        maybeSingle() {
          const res = execute();
          const row = Array.isArray(res.data) ? res.data[0] ?? null : res.data;
          return Promise.resolve({ data: row, error: null });
        },
        then(resolve: (val: { data: unknown; error: null }) => unknown) {
          return Promise.resolve(execute()).then(resolve);
        }
      };

      return builder;
    },
    auth: {
      admin: {
        async listUsers() {
          return {
            data: { users: options.authUsers ?? [] },
            error: null
          };
        }
      }
    }
  };

  return { client: client as unknown as SupabaseClient<Database>, tables, mutations };
}

test("Conta de demonstração (enzorvalerio9@gmail.com): resolução estrita, população coerente e idempotência", async () => {
  // 1. Não confunde enzorvalerio9@gmail.com com outro e-mail parecido e nunca cria usuário/loja inexistente
  const wrongEmailDb = createStatefulSupabaseClient({
    authUsers: [{ id: "user-other", email: "enzovalerio9@gmail.com" }],
    establishments: [{ id: "est-other", name: "Outra Loja", owner_id: "user-other" }]
  });
  const missingUserRes = await resolveTargetDemoEstablishment(wrongEmailDb.client, TARGET_DEMO_ACCOUNT_EMAIL);
  assert.equal(missingUserRes.data, null);
  assert.ok(missingUserRes.error?.includes("enzorvalerio9@gmail.com"));
  assert.equal(wrongEmailDb.mutations.length, 0);
  assert.equal(wrongEmailDb.tables.establishments.length, 1);

  // 2. Aborta se o usuário existir sem estabelecimento cadastrado (sem criar nova loja)
  const noStoreDb = createStatefulSupabaseClient({
    authUsers: [{ id: "user-demo", email: "enzorvalerio9@gmail.com" }],
    establishments: []
  });
  const missingStoreRes = await resolveTargetDemoEstablishment(noStoreDb.client);
  assert.equal(missingStoreRes.data, null);
  assert.ok(missingStoreRes.error?.includes("Nenhum estabelecimento existente"));
  assert.equal(noStoreDb.mutations.length, 0);

  // 3. Resolve usuário e estabelecimento existentes e popula todos os módulos com isolamento e idempotência
  const demoDb = createStatefulSupabaseClient({
    authUsers: [
      { id: "user-other", email: "outra.conta@confeitaria.com" },
      { id: "user-demo", email: "enzorvalerio9@gmail.com" }
    ],
    establishments: [
      { id: "est-other", name: "Confeitaria Principal", owner_id: "user-other" },
      { id: "est-demo", name: "Ateliê Demo", owner_id: "user-demo" }
    ]
  });

  const resolved = await resolveTargetDemoEstablishment(demoDb.client);
  assert.equal(resolved.error, undefined);
  assert.equal(resolved.data?.userId, "user-demo");
  assert.equal(resolved.data?.establishmentId, "est-demo");

  const refDate = new Date(2026, 11, 15, 10, 0, 0);
  const firstRun = await seedDemoEstablishmentData(
    demoDb.client,
    resolved.data!.establishmentId,
    resolved.data!.userId,
    refDate
  );

  assert.equal(firstRun.warnings.length, 0);
  assert.equal(firstRun.customersCreated, 6);
  assert.equal(firstRun.productsCreated, 8);
  assert.equal(firstRun.ordersCreated, 10);
  assert.equal(firstRun.expensesCreated, 5);

  assert.equal(demoDb.tables.customers.length, 6);
  assert.equal(demoDb.tables.products.length, 8);
  assert.equal(demoDb.tables.inventory_items.length, 8);
  assert.equal(demoDb.tables.orders.length, 10);
  assert.equal(demoDb.tables.production_tasks.length, 10);
  assert.equal(demoDb.tables.deliveries.length, 10);
  assert.equal(demoDb.tables.expenses.length, 5);

  // Níveis de estoque cobrem ok, low, critical e overstock
  const levels = new Set(demoDb.tables.inventory_items.map(i => i.level));
  assert.deepEqual(levels, new Set(["ok", "low", "critical", "overstock"]));

  // Todas as 4 etapas de produção e 4 status de entrega estão representados
  assert.deepEqual(
    new Set(demoDb.tables.production_tasks.map(t => t.stage)),
    new Set(["A preparar", "Em produção", "Prontos", "Concluído"])
  );
  assert.deepEqual(
    new Set(demoDb.tables.deliveries.map(d => d.status)),
    new Set(["Agendada", "Em rota", "Entregue", "Cancelada"])
  );

  // Pagamentos incluem Pago e Pendente e orders refletem Pago, Parcial e Pendente
  assert.deepEqual(
    new Set(demoDb.tables.payments.map(p => p.status)),
    new Set(["Pago", "Pendente"])
  );
  assert.deepEqual(
    new Set(demoDb.tables.orders.map(o => o.payment_status)),
    new Set(["Pago", "Parcial", "Pendente"])
  );

  // Todos os registros estão estritamente vinculados a est-demo e user-demo, nunca est-other
  for (const tableName of [
    "customers",
    "products",
    "inventory_items",
    "orders",
    "order_items",
    "payments",
    "production_tasks",
    "deliveries",
    "expenses"
  ]) {
    for (const row of demoDb.tables[tableName]) {
      assert.equal(row.establishment_id, "est-demo", `Registro em ${tableName} vazou estabelecimento`);
    }
  }
  for (const row of [...demoDb.tables.payments, ...demoDb.tables.expenses]) {
    assert.equal(row.recorded_by, "user-demo");
  }
  assert.equal(demoDb.tables.establishments.length, 2);

  // 4. Segunda execução é 100% idempotente e não insere duplicatas
  const mutationsBeforeSecondRun = demoDb.mutations.length;
  const secondRun = await seedDemoEstablishmentData(
    demoDb.client,
    resolved.data!.establishmentId,
    resolved.data!.userId,
    refDate
  );

  assert.equal(secondRun.warnings.length, 0);
  assert.equal(secondRun.customersCreated, 0);
  assert.equal(secondRun.customersSkipped, 6);
  assert.equal(secondRun.productsCreated, 0);
  assert.equal(secondRun.productsSkipped, 8);
  assert.equal(secondRun.ordersCreated, 0);
  assert.equal(secondRun.ordersSkipped, 10);
  assert.equal(secondRun.paymentsCreated, 0);
  assert.equal(secondRun.expensesCreated, 0);
  assert.equal(secondRun.expensesSkipped, 5);
  assert.equal(demoDb.mutations.length, mutationsBeforeSecondRun);
});



