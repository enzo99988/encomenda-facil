import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, DeliveryRecord, ExpenseRecord, OrderRecord } from "../src/types/database";
import { setSupabaseClientForTest } from "../src/lib/supabase/client";
import {
  ACTIVE_DATA_MODE,
  DEFAULT_LOCAL_ACCOUNT_ID,
  isLocalDataMode,
  setDataSourceModeForTest
} from "../src/lib/dataMode";
import { resetLocalStoreForTest } from "../src/lib/local/localStore";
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
  addOrderItem,
  createCustomer,
  createEstablishment,
  createExpense,
  createOrder,
  createPayment,
  createProductWithInventory,
  deleteCustomer,
  deleteExpense,
  deleteOrder,
  deleteOrderItem,
  deletePayment,
  deleteProduct,
  ensureInventoryItem,
  ensureUserEstablishment,
  formatSupabaseError,
  getEstablishmentSettings,
  isAuthorizationError,
  isJwtExpiredError,
  isSessionExpiringSoon,
  listCustomers,
  listDeliveries,
  listExpenses,
  listInventoryAlerts,
  listMonthlyFinancialSummaries,
  listOrderFinancialSummaries,
  listOrderItems,
  listOrders,
  listPayments,
  listProductionTasks,
  listProductsWithInventory,
  listUserEstablishments,
  parseAuthCallbackFromUrl,
  PERMISSION_DENIED_MESSAGE,
  refreshActiveSession,
  saveEstablishmentSettings,
  SESSION_EXPIRED_MESSAGE,
  signOutUser,
  signUpWithEmail,
  translateAuthError,
  updateCustomer,
  updateDelivery,
  updateExpense,
  updateInventoryLimits,
  updateInventoryQuantity,
  updateOrder,
  updateOrderItem,
  updateOrderStatus,
  updatePaymentStatus,
  updateProduct,
  updateProductionStage,
  updateUserPassword,
  upsertDeliveryForOrder,
  upsertProductionTaskForOrder,
  type ProductWithInventory
} from "../src/services";

function installMockBrowserStorage() {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const store = new Map<string, string>();
  (globalThis as { window?: unknown }).window = {
    location: { origin: "https://encomenda-facil.local" },
    localStorage: {
      getItem(key: string) {
        return store.has(key) ? store.get(key)! : null;
      },
      setItem(key: string, value: string) {
        store.set(key, String(value));
      },
      removeItem(key: string) {
        store.delete(key);
      },
      clear() {
        store.clear();
      }
    }
  };
  return {
    store,
    restore() {
      if (originalWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = originalWindow;
      }
    }
  };
}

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
        then(resolve: (val: { data: unknown; error: unknown; count?: number }) => unknown) {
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

function createStatefulSupabaseClient(options: {
  authUsers?: Array<{ id: string; email: string }>;
  establishments?: Array<Record<string, unknown>>;
}) {
  let seq = 1;
  const nextId = (prefix: string) => `${prefix}-${seq++}`;
  const tables: Record<string, Array<Record<string, unknown>>> = {
    establishments: [...(options.establishments ?? [])],
    establishment_settings: [],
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
              if (table === "inventory_items") {
                list[idx].level = computeLevel(
                  Number(list[idx].quantity ?? 0),
                  Number(list[idx].min_quantity ?? 0),
                  list[idx].max_quantity === null || list[idx].max_quantity === undefined
                    ? null
                    : Number(list[idx].max_quantity)
                );
              }
              return { ...list[idx] };
            }
            if (!row.id) row.id = nextId(table.slice(0, 4));
            if (table === "inventory_items") {
              row.level = computeLevel(
                Number(row.quantity ?? 0),
                Number(row.min_quantity ?? 0),
                row.max_quantity === null || row.max_quantity === undefined
                  ? null
                  : Number(row.max_quantity)
              );
            }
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
              if (table === "inventory_items") {
                list[i].level = computeLevel(
                  Number(list[i].quantity ?? 0),
                  Number(list[i].min_quantity ?? 0),
                  list[i].max_quantity === null || list[i].max_quantity === undefined
                    ? null
                    : Number(list[i].max_quantity)
                );
              }
              updated.push({ ...list[i] });
            }
          }
          mutations.push({ table, op, payload });
          return { data: updated, error: null };
        }

        if (op === "delete") {
          const deleted: Array<Record<string, unknown>> = [];
          for (let i = list.length - 1; i >= 0; i -= 1) {
            if (applyFilters([list[i]], filters).length === 1) {
              deleted.push(list[i]);
              list.splice(i, 1);
            }
          }
          mutations.push({ table, op, payload });
          return { data: deleted, error: null };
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

test("analytics: cálculos reais do Dashboard, Estoque, Relatórios e validações", () => {
  const refDate = new Date(2026, 11, 15, 10, 0, 0);
  const todayIso = getLocalDateIso(refDate);
  const yesterdayIso = addDaysIso(refDate, -1);
  const oldIso = addDaysIso(refDate, -60);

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
    },
    {
      id: "ord-3",
      establishment_id: "est-1",
      customer_id: null,
      code: "EF-1003",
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
  assert.equal(dash.totalOrdersCount, 3);
  assert.equal(dash.inProductionCount, 1);
  assert.equal(dash.upcomingDeliveriesCount, 1);
  assert.equal(dash.todayTotal, 1);
  assert.equal(dash.todayProduction, 1);
  assert.equal(dash.stockAlerts.length, 2);

  const rep7d = computeReportMetrics(orders, expenses, [], [], "7d", refDate);
  assert.equal(rep7d.dailyRevenue.length, 7);
  assert.equal(rep7d.dailyOrders.length, 7);

  const rep30d = computeReportMetrics(orders, expenses, [], [], "30d", refDate);
  assert.equal(rep30d.dailyRevenue.length, 30);
  assert.equal(rep30d.revenue, 300);
  assert.equal(rep30d.received, 200);
  assert.equal(rep30d.pending, 100);
  assert.equal(rep30d.productCost, 100);
  assert.equal(rep30d.expensesTotal, 50);
  assert.equal(rep30d.netProfit, 150);
  assert.equal(rep30d.completedCount, 1);
  assert.equal(rep30d.averageTicket, 150);

  const repMonth = computeReportMetrics(orders, expenses, [], [], "month", refDate);
  assert.equal(repMonth.dailyRevenue.length, 15);

  const repAll = computeReportMetrics(orders, expenses, [], [], "all", refDate);
  assert.equal(repAll.dailyOrders.reduce((s, p) => s + p.value, 0), 3);

  assert.equal(isValidUuid("550e8400-e29b-41d4-a716-446655440000"), true);
  assert.equal(isValidUuid("nao-eh-uuid"), false);
  assert.equal(isValidEmailFormat(""), true);
  assert.equal(isValidEmailFormat("contato@confeitaria.com.br"), true);
  assert.equal(isValidEmailFormat("invalido@"), false);
  assert.equal(isValidPhoneFormat(""), true);
  assert.equal(isValidPhoneFormat("(11) 99999-0000"), true);
  assert.equal(isValidPhoneFormat("1234"), false);
  assert.equal(isValidPhoneFormat("abc12345678"), false);
});

test("modo local: boot autônomo, CRUD completo nos 8 módulos, integridade, isolamento e persistência após reload", async () => {
  const storage = installMockBrowserStorage();
  resetLocalStoreForTest();

  // Prova que nenhuma chamada ao Supabase ocorre em Modo Local
  setSupabaseClientForTest({
    from() {
      throw new Error("Supabase não deve ser chamado em modo local!");
    }
  } as unknown as SupabaseClient<Database>);

  try {
    assert.equal(ACTIVE_DATA_MODE, "local");
    assert.equal(isLocalDataMode(), true);

    // 1. Boot inicial sem conexão: lista vazia -> cria estabelecimento padrão idempotente
    const initialList = await listUserEstablishments();
    assert.equal(initialList.error, undefined);
    assert.equal(initialList.data.length, 0);

    const est1 = await ensureUserEstablishment(DEFAULT_LOCAL_ACCOUNT_ID, "Ateliê Doce Mel");
    assert.equal(est1.error, undefined);
    assert.ok(est1.data?.id);
    const estId = est1.data!.id;

    // Segunda chamada reutiliza o mesmo estabelecimento
    const est1Again = await ensureUserEstablishment(DEFAULT_LOCAL_ACCOUNT_ID, "Outro Nome");
    assert.equal(est1Again.data?.id, estId);

    const initialSettings = await getEstablishmentSettings(estId);
    assert.equal(initialSettings.data?.shop_name, "Ateliê Doce Mel");

    // 2. Clientes: criar e editar
    const cust1Res = await createCustomer(estId, {
      name: "Paula Mendes",
      initials: "PM",
      phone: "(11) 99999-1234",
      email: "paula@exemplo.com",
      since_label: "Cliente desde jan. de 2026"
    });
    assert.equal(cust1Res.error, undefined);
    const cust1Id = cust1Res.data!.id;

    const cust2Res = await createCustomer(estId, {
      name: "Carlos Dias",
      initials: "CD",
      phone: "(11) 98888-1111"
    });
    assert.equal(cust2Res.error, undefined);

    const custUpdated = await updateCustomer(estId, cust1Id, {
      name: "Paula Mendes Silva",
      initials: "PM",
      phone: "(11) 99999-1234",
      email: "paula@exemplo.com"
    });
    assert.equal(custUpdated.data?.name, "Paula Mendes Silva");

    // 3. Produtos e estoque: validação min/max, alertas e proteção de exclusão
    const invalidProd = await createProductWithInventory(estId, {
      name: "Farinha Especial",
      category: "Insumos",
      unit: "kg",
      cost_price: 8,
      sale_price: 0,
      quantity: 5,
      min_quantity: 10,
      max_quantity: 4
    });
    assert.equal(invalidProd.data, null);
    assert.ok(invalidProd.error?.includes("estoque máximo"));

    const prod1Res = await createProductWithInventory(estId, {
      name: "Bolo Pistache",
      category: "Bolos",
      unit: "un.",
      cost_price: 50,
      sale_price: 150,
      quantity: 4,
      min_quantity: 2,
      max_quantity: 12,
      active: true
    });
    assert.equal(prod1Res.data?.inventory?.level, "ok");
    const prod1Id = prod1Res.data!.product.id;

    const prod2Res = await createProductWithInventory(estId, {
      name: "Brigadeiro Gourmet",
      category: "Doces",
      unit: "un.",
      cost_price: 2,
      sale_price: 5,
      quantity: 3,
      min_quantity: 5,
      max_quantity: 20,
      active: true
    });
    assert.equal(prod2Res.data?.inventory?.level, "low");
    const prod2Id = prod2Res.data!.product.id;

    const prodInactiveRes = await createProductWithInventory(estId, {
      name: "Sazonal Inativo",
      category: "Outros",
      unit: "un.",
      cost_price: 10,
      sale_price: 30,
      quantity: 1,
      min_quantity: 0,
      max_quantity: null,
      active: false
    });
    const prodInactiveId = prodInactiveRes.data!.product.id;

    await updateProduct(estId, prod1Id, {
      name: "Bolo Pistache Premium",
      category: "Bolos",
      unit: "un.",
      cost_price: 55,
      sale_price: 160,
      active: true
    });

    const badLimits = await updateInventoryLimits(estId, prod2Res.data!.inventory!.id, {
      quantity: 3,
      min_quantity: 10,
      max_quantity: 5
    });
    assert.ok(badLimits.error?.includes("estoque máximo"));

    await updateInventoryQuantity(estId, prod2Res.data!.inventory!.id, 0);
    const alertsRes = await listInventoryAlerts(estId);
    assert.equal(alertsRes.data.length, 1);
    assert.equal(alertsRes.data[0].level, "critical");

    const ensuredInv = await ensureInventoryItem(estId, prodInactiveId, {
      quantity: 30,
      min_quantity: 5,
      max_quantity: 20
    });
    assert.equal(ensuredInv.data?.level, "overstock");

    // 4. Pedidos, itens do pedido, recálculo automático e proteção de produto
    const inactiveOrd = await createOrder(estId, {
      customer_name: "Teste",
      item_summary: "1x Inativo",
      delivery_date: getLocalDateIso(),
      amount: 30,
      items: [{ product_id: prodInactiveId, quantity: 1 }]
    });
    assert.ok(inactiveOrd.error?.includes("inativo"));

    const todayIso = getLocalDateIso();
    const ordRes = await createOrder(estId, {
      customer_id: cust1Id,
      customer_name: "Paula Mendes Silva",
      item_summary: "1x Bolo Pistache Premium",
      delivery_date: todayIso,
      delivery_time: "15:00",
      amount: 0,
      address: "Rua das Flores, 120",
      notes: "Escrever Parabéns",
      items: [{ product_id: prod1Id, quantity: 1, notes: "Recheio duplo" }]
    });
    assert.equal(ordRes.error, undefined);
    const orderId = ordRes.data!.id;
    assert.equal(ordRes.data!.amount, 160);
    assert.equal(ordRes.data!.total_cost, 55);
    assert.equal(ordRes.data!.pending_amount, 160);

    // Adiciona segundo item e altera quantidade -> totais atualizam
    const addItemRes = await addOrderItem(estId, orderId, {
      product_id: prod2Id,
      quantity: 10,
      notes: "Forminha dourada"
    });
    assert.equal(addItemRes.error, undefined);

    const updItemRes = await updateOrderItem(estId, addItemRes.data!.id, {
      quantity: 8,
      unit_price: 5,
      unit_cost: 2,
      notes: "Forminha branca"
    });
    assert.equal(updItemRes.error, undefined);

    let ordersNow = (await listOrders(estId)).data;
    assert.equal(ordersNow[0].amount, 200); // 160 + 40
    assert.equal(ordersNow[0].total_cost, 71); // 55 + 16

    // Excluir segundo item -> volta para 160
    const delItemRes = await deleteOrderItem(estId, addItemRes.data!.id);
    assert.equal(delItemRes.data, true);
    ordersNow = (await listOrders(estId)).data;
    assert.equal(ordersNow[0].amount, 160);
    assert.equal(ordersNow[0].total_cost, 55);

    // Produto vinculado a order_items não pode ser removido
    const delLinkedProd = await deleteProduct(estId, prod1Id);
    assert.equal(delLinkedProd.data, false);
    assert.ok(delLinkedProd.error?.includes("pedidos"));

    // Produto não vinculado pode ser removido
    const delFreeProd = await deleteProduct(estId, prodInactiveId);
    assert.equal(delFreeProd.data, true);

    // 5. Sincronização bidirecional Pedidos <-> Produção <-> Entregas
    const tasks = (await listProductionTasks(estId)).data;
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].stage, "A preparar");

    const delivs = (await listDeliveries(estId)).data;
    assert.equal(delivs.length, 1);
    assert.equal(delivs[0].status, "Agendada");

    await updateProductionStage(estId, tasks[0].id, "Em produção");
    assert.equal((await listOrders(estId)).data[0].status, "Em produção");

    await updateDelivery(estId, delivs[0].id, { status: "Entregue" });
    assert.equal((await listOrders(estId)).data[0].status, "Entregue");
    assert.equal((await listProductionTasks(estId)).data[0].stage, "Concluído");

    // Reabrir entrega entregue reabre pedido para Pronto
    await updateDelivery(estId, delivs[0].id, { status: "Agendada" });
    assert.equal((await listOrders(estId)).data[0].status, "Pronto");

    // Marcar Cancelada não força status do pedido
    await updateDelivery(estId, delivs[0].id, { status: "Cancelada" });
    assert.equal((await listOrders(estId)).data[0].status, "Pronto");

    // 6. Pagamentos, despesas e proteção contra exclusão de pedido pago
    const overPay = await createPayment(estId, DEFAULT_LOCAL_ACCOUNT_ID, {
      order_id: orderId,
      amount: 200,
      payment_method: "Pix",
      status: "Pago"
    });
    assert.equal(overPay.data, null);
    assert.ok(overPay.error?.includes("excede"));

    const pay1 = await createPayment(estId, DEFAULT_LOCAL_ACCOUNT_ID, {
      order_id: orderId,
      amount: 60,
      payment_method: "Pix",
      status: "Pago"
    });
    assert.equal(pay1.error, undefined);
    ordersNow = (await listOrders(estId)).data;
    assert.equal(ordersNow[0].payment_status, "Parcial");
    assert.equal(ordersNow[0].paid_amount, 60);
    assert.equal(ordersNow[0].pending_amount, 100);

    // Pedido com pagamento não pode ser excluído
    const delPaidOrd = await deleteOrder(estId, orderId);
    assert.equal(delPaidOrd.data, false);
    assert.ok(delPaidOrd.error?.includes("pagamentos"));

    const pay2 = await createPayment(estId, DEFAULT_LOCAL_ACCOUNT_ID, {
      order_id: orderId,
      amount: 100,
      payment_method: "Cartão de crédito",
      status: "Pago"
    });
    ordersNow = (await listOrders(estId)).data;
    assert.equal(ordersNow[0].payment_status, "Pago");

    await updatePaymentStatus(estId, pay2.data!.id, "Estornado");
    assert.equal((await listOrders(estId)).data[0].payment_status, "Parcial");
    await deletePayment(estId, pay2.data!.id);
    assert.equal((await listPayments(estId)).data.length, 1);

    // Despesas CRUD + resumos financeiros
    const exp1 = await createExpense(estId, DEFAULT_LOCAL_ACCOUNT_ID, {
      description: "Botijão de Gás",
      category: "Energia e Gás",
      amount: 95,
      expense_date: todayIso,
      payment_method: "Pix"
    });
    assert.equal(exp1.error, undefined);
    await updateExpense(estId, exp1.data!.id, {
      description: "Botijão P13",
      category: "Energia e Gás",
      amount: 100,
      expense_date: todayIso,
      payment_method: "Pix"
    });

    const expTemp = await createExpense(estId, DEFAULT_LOCAL_ACCOUNT_ID, {
      description: "Despesa temporária",
      category: "Outros",
      amount: 10,
      expense_date: todayIso
    });
    await deleteExpense(estId, expTemp.data!.id);
    assert.equal((await listExpenses(estId)).data.length, 1);

    const orderFin = await listOrderFinancialSummaries(estId);
    assert.equal(orderFin.data[0].gross_profit, 105); // 160 - 55
    const monthlyFin = await listMonthlyFinancialSummaries(estId);
    assert.equal(monthlyFin.data[0].total_revenue, 160);
    assert.equal(monthlyFin.data[0].total_expenses, 100);
    assert.equal(monthlyFin.data[0].net_profit, 5); // 160 - 55 - 100

    // Excluir cliente mantém pedido com customer_id = null
    const delCust = await deleteCustomer(estId, cust2Res.data!.id);
    assert.equal(delCust.data, true);
    const delLinkedCust = await deleteCustomer(estId, cust1Id);
    assert.equal(delLinkedCust.data, true);
    assert.equal((await listCustomers(estId)).data.length, 0);
    assert.equal((await listOrders(estId)).data[0].customer_id, null);

    // 7. Configurações e segunda loja com isolamento estrito
    const savedSettings = await saveEstablishmentSettings(estId, {
      shop_name: "Ateliê Doce Mel Oficial",
      whatsapp: "(11) 99999-8888",
      email: "contato@docemel.com",
      seasonal_decor_enabled: false
    });
    assert.equal(savedSettings.data?.shop_name, "Ateliê Doce Mel Oficial");

    const est2 = await createEstablishment(DEFAULT_LOCAL_ACCOUNT_ID, "Filial Centro");
    assert.equal(est2.error, undefined);
    const est2Id = est2.data!.id;
    assert.equal((await listOrders(est2Id)).data.length, 0);
    assert.equal((await listProductsWithInventory(est2Id)).data.length, 0);
    assert.equal((await listExpenses(est2Id)).data.length, 0);

    // 8. Simula recarregamento do navegador (limpa cache de memória e recarrega do armazenamento persistente)
    resetLocalStoreForTest();
    const reloadedStores = await listUserEstablishments();
    assert.equal(reloadedStores.data.length, 2);
    assert.equal(reloadedStores.data[0].name, "Ateliê Doce Mel Oficial");

    const reloadedSettings = await getEstablishmentSettings(estId);
    assert.equal(reloadedSettings.data?.seasonal_decor_enabled, false);
    assert.equal((await listOrders(estId)).data[0].amount, 160);
    assert.equal((await listOrderItems(estId)).data.length, 1);
    assert.equal((await listPayments(estId)).data.length, 1);
    assert.equal((await listExpenses(estId)).data[0].description, "Botijão P13");
  } finally {
    setSupabaseClientForTest(undefined);
    resetLocalStoreForTest();
    storage.restore();
  }
});

test("arquitetura individual: ausência de papéis e telas de equipe no runtime", () => {
  const appSource = fs.readFileSync(path.resolve(process.cwd(), "src/components/EncomendaApp.tsx"), "utf8");
  const typesSource = fs.readFileSync(path.resolve(process.cwd(), "src/types/database.ts"), "utf8");
  const estServiceSource = fs.readFileSync(
    path.resolve(process.cwd(), "src/services/establishmentsService.ts"),
    "utf8"
  );

  for (const forbidden of [
    "establishment_members",
    "EstablishmentRole",
    "getEstablishmentRole",
    "listEstablishmentMembers",
    "addEstablishmentMember",
    "get_establishment_role",
    "has_establishment_role"
  ]) {
    assert.equal(appSource.includes(forbidden), false, `EncomendaApp ainda referencia ${forbidden}`);
    assert.equal(typesSource.includes(forbidden), false, `database.ts ainda referencia ${forbidden}`);
    assert.equal(estServiceSource.includes(forbidden), false, `establishmentsService ainda referencia ${forbidden}`);
  }
});

test("adaptador supabase isolado (reparo futuro): filtros por establishment_id, rollback e helpers de auth sem rede", async () => {
  setDataSourceModeForTest("supabase");
  const spy = createSpySupabaseClient([{ id: "row-1", cost_price: 45, sale_price: 90 }]);
  setSupabaseClientForTest(spy.client);

  try {
    // 1. Pagamento preserva recorded_by e establishment_id
    await createPayment("est-A", "user-1", {
      order_id: "ord-1",
      amount: 50,
      payment_method: "Pix",
      status: "Pendente"
    });
    const payCall = spy.calls.at(-1)!;
    assert.equal(payCall.table, "payments");
    assert.equal((payCall.payload as Record<string, unknown>).establishment_id, "est-A");

    // 2. updateOrder e updateOrderItem sem bloqueio por cargo
    await updateOrder("est-A", "ord-1", { customer_name: "Ana", amount: 180, total_cost: 60 });
    const ordCall = spy.calls.find(c => c.table === "orders" && c.op === "update")!;
    assert.equal((ordCall.payload as Record<string, unknown>).amount, 180);

    await updateOrderItem("est-A", "item-1", { quantity: 3, unit_price: 42, unit_cost: 18 });
    const itemCall = spy.calls.at(-1)!;
    assert.equal((itemCall.payload as Record<string, unknown>).unit_price, 42);

    // 3. saveEstablishmentSettings atualiza establishment_settings e establishments
    const callsBeforeSave = spy.calls.length;
    await saveEstablishmentSettings("est-A", { shop_name: "Loja Teste" });
    assert.deepEqual(
      spy.calls.slice(callsBeforeSave).map(c => c.table),
      ["establishment_settings", "establishments"]
    );

    // 4. Listadores filtram estritamente por establishment_id
    const startIdx = spy.calls.length;
    await Promise.all([
      listOrders("est-B"),
      listCustomers("est-B"),
      listProductsWithInventory("est-B"),
      listInventoryAlerts("est-B"),
      listExpenses("est-B"),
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
    setDataSourceModeForTest("local");
  }
});

test("adaptador supabase isolado: rollback de criação de pedido, auth helpers e tradução de erros", async () => {
  setDataSourceModeForTest("supabase");

  const rollbackSpy = createSpySupabaseClient([], {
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
  setSupabaseClientForTest(rollbackSpy.client);
  try {
    const resFail = await createOrder("est-A", {
      customer_name: "Cliente Teste",
      item_summary: "1x Bolo",
      delivery_date: "2026-12-10",
      amount: 100,
      items: [{ product_id: "prod-1", quantity: 1 }]
    });
    assert.equal(resFail.data, null);
    assert.ok(resFail.error?.includes("Erro simulado de item"));
    assert.equal(
      rollbackSpy.calls.some(c => c.table === "orders" && c.op === "delete"),
      true
    );
  } finally {
    setSupabaseClientForTest(undefined);
  }

  // Auth helpers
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

  assert.equal(isAuthorizationError({ code: "42501", message: "new row violates row-level security policy" }), true);
  assert.equal(isJwtExpiredError({ code: "42501", message: "new row violates row-level security policy" }), false);
  assert.equal(isJwtExpiredError({ code: "PGRST301", message: "JWT expired" }), true);
  assert.equal(formatSupabaseError({ code: "42501", message: "rls" }), PERMISSION_DENIED_MESSAGE);
  assert.equal(formatSupabaseError({ code: "PGRST301", message: "JWT expired" }), SESSION_EXPIRED_MESSAGE);
  assert.equal(translateAuthError("JWT expired"), SESSION_EXPIRED_MESSAGE);

  const nowSec = Math.floor(Date.now() / 1000);
  assert.equal(isSessionExpiringSoon({ expires_at: nowSec - 10 }), true);
  assert.equal(isSessionExpiringSoon({ expires_at: nowSec + 3600 }), false);

  const storage = installMockBrowserStorage();
  const authSpy = createSpySupabaseClient();
  setSupabaseClientForTest(authSpy.client);
  try {
    await signUpWithEmail("dona@confeitaria.com", "segredo123", "Doce Sabor");
    const signUpArgs = authSpy.authCalls[0]?.args as {
      options?: { emailRedirectTo?: string; data?: { shop_name?: string } };
    };
    assert.equal(signUpArgs.options?.emailRedirectTo, "https://encomenda-facil.local");
    assert.equal(signUpArgs.options?.data?.shop_name, "Doce Sabor");

    const upd = await updateUserPassword("novaSenha123");
    assert.equal(upd.error, undefined);
    assert.deepEqual(authSpy.authCalls[1]?.args, { password: "novaSenha123" });
  } finally {
    storage.restore();
    setSupabaseClientForTest(undefined);
  }

  const signOutScopes: Array<string | undefined> = [];
  setSupabaseClientForTest({
    auth: {
      async refreshSession() {
        return {
          data: {
            user: { id: "user-refreshed", email: "dona@confeitaria.com" },
            session: { access_token: "new-token", user: { id: "user-refreshed" } }
          },
          error: null
        };
      },
      async signOut(options?: { scope?: string }) {
        signOutScopes.push(options?.scope);
        if (!options?.scope) {
          return { error: { message: "Auth session missing!" } };
        }
        return { error: null };
      }
    }
  } as unknown as SupabaseClient<Database>);
  try {
    const okRes = await refreshActiveSession();
    assert.equal(okRes.error, undefined);
    assert.equal(okRes.user?.id, "user-refreshed");

    const out = await signOutUser();
    assert.equal(out.error, undefined);
    assert.deepEqual(signOutScopes, [undefined, "local"]);
  } finally {
    setSupabaseClientForTest(undefined);
    setDataSourceModeForTest("local");
  }
});

test("seedDemoAccountLib: resolução e população idempotente em cliente simulado", async () => {
  const demoDb = createStatefulSupabaseClient({
    authUsers: [
      { id: "user-other", email: "outra.conta@confeitaria.com" },
      { id: "user-demo", email: TARGET_DEMO_ACCOUNT_EMAIL }
    ],
    establishments: [
      { id: "est-other", name: "Confeitaria Principal", owner_id: "user-other" },
      { id: "est-demo", name: "Ateliê Demo", owner_id: "user-demo" }
    ]
  });

  setDataSourceModeForTest("supabase");
  try {
    const resolved = await resolveTargetDemoEstablishment(demoDb.client);
    assert.equal(resolved.error, undefined);
    assert.equal(resolved.data?.establishmentId, "est-demo");

    const refDate = new Date(2026, 11, 15, 10, 0, 0);
    const firstRun = await seedDemoEstablishmentData(
      demoDb.client,
      resolved.data!.establishmentId,
      resolved.data!.userId,
      refDate
    );

    assert.equal(firstRun.warnings.length, 0);
    assert.equal(firstRun.ordersCreated, 10);
    assert.equal(demoDb.tables.orders.length, 10);

    const mutationsBefore = demoDb.mutations.length;
    const secondRun = await seedDemoEstablishmentData(
      demoDb.client,
      resolved.data!.establishmentId,
      resolved.data!.userId,
      refDate
    );
    assert.equal(secondRun.ordersCreated, 0);
    assert.equal(secondRun.ordersSkipped, 10);
    assert.equal(demoDb.mutations.length, mutationsBefore);
  } finally {
    setDataSourceModeForTest("local");
  }

  // Também garante que upsertProductionTaskForOrder e upsertDeliveryForOrder em modo local não duplicam
  resetLocalStoreForTest();
  try {
    const est = await ensureUserEstablishment(DEFAULT_LOCAL_ACCOUNT_ID, "Loja Local Teste");
    const eid = est.data!.id;
    const ord = await createOrder(eid, {
      customer_name: "Ana",
      item_summary: "1x Torta",
      delivery_date: "2026-12-20",
      amount: 120
    });
    await upsertProductionTaskForOrder(eid, { ...ord.data!, status: "Em produção" });
    assert.equal((await listProductionTasks(eid)).data.length, 1);

    await upsertDeliveryForOrder(eid, {
      order_id: ord.data!.id,
      scheduled_date: "2026-12-21",
      scheduled_time: "17:00",
      address: "Rua X, 10",
      status: "Entregue"
    });
    assert.equal((await listDeliveries(eid)).data.length, 1);
    assert.equal((await listOrders(eid)).data[0].status, "Entregue");
  } finally {
    resetLocalStoreForTest();
  }
});

test("AuthGate: transições de sessão, recuperação de senha, estabilidade de token e preservação do Modo Local", async () => {
  const { resolveAuthStateTransition } = await import("../src/components/AuthGate");
  const { sendPasswordReset, signInWithEmail } = await import("../src/services/authService");

  assert.equal(ACTIVE_DATA_MODE, "local");
  assert.equal(isLocalDataMode(), true);

  const sampleSession = {
    access_token: "token-1",
    refresh_token: "refresh-1",
    expires_in: 3600,
    token_type: "bearer",
    user: { id: "supa-user-1", email: "confeiteira@exemplo.com" }
  } as unknown as import("@supabase/supabase-js").Session;

  // 1. Login inicial
  const signedIn = resolveAuthStateTransition({ session: null, isRecovery: false }, "SIGNED_IN", sampleSession);
  assert.equal(signedIn.session?.user.email, "confeiteira@exemplo.com");
  assert.equal(signedIn.isRecovery, false);

  // 2. Atualização normal de token ou resposta nula transitória não derruba sessão ativa
  const refreshed = resolveAuthStateTransition(signedIn, "TOKEN_REFRESHED", {
    ...sampleSession,
    access_token: "token-2"
  } as unknown as import("@supabase/supabase-js").Session);
  assert.equal(refreshed.session?.access_token, "token-2");
  assert.equal(refreshed.isRecovery, false);

  const transientGlitch = resolveAuthStateTransition(refreshed, "TOKEN_REFRESHED", null);
  assert.equal(transientGlitch.session?.access_token, "token-2");

  // 3. Fluxo de recuperação ativa modo isRecovery sem liberar o app antes de redefinir senha
  const recovery = resolveAuthStateTransition(
    { session: null, isRecovery: false },
    "PASSWORD_RECOVERY",
    sampleSession
  );
  assert.equal(recovery.isRecovery, true);
  assert.equal(recovery.session?.user.id, "supa-user-1");

  // 4. Logout limpa sessão e isRecovery
  const signedOut = resolveAuthStateTransition(recovery, "SIGNED_OUT", null);
  assert.equal(signedOut.session, null);
  assert.equal(signedOut.isRecovery, false);

  // 5. signInWithEmail e sendPasswordReset funcionam com Local Mode ativo sem acessar tabelas remotas
  const authEvents: Array<{ method: string; args: unknown }> = [];
  const storage = installMockBrowserStorage();
  setSupabaseClientForTest({
    auth: {
      async signInWithPassword(args: unknown) {
        authEvents.push({ method: "signInWithPassword", args });
        return { data: { user: sampleSession.user, session: sampleSession }, error: null };
      },
      async resetPasswordForEmail(emailArg: string, opts: unknown) {
        authEvents.push({ method: "resetPasswordForEmail", args: { emailArg, opts } });
        return { data: {}, error: null };
      }
    }
  } as unknown as SupabaseClient<Database>);

  try {
    const loginRes = await signInWithEmail("confeiteira@exemplo.com", "segredo123");
    assert.equal(loginRes.error, undefined);
    assert.equal(loginRes.session?.user.email, "confeiteira@exemplo.com");

    const resetRes = await sendPasswordReset("confeiteira@exemplo.com");
    assert.equal(resetRes.error, undefined);
    assert.equal(authEvents[0]?.method, "signInWithPassword");
    assert.equal(authEvents[1]?.method, "resetPasswordForEmail");
    assert.equal(isLocalDataMode(), true);
  } finally {
    setSupabaseClientForTest(undefined);
    storage.restore();
  }
});

test("AuthHardening: tradução de rede/timeout/provedor, catch seguro e fetchWithTimeout", async () => {
  const { fetchWithTimeout } = await import("../src/lib/supabase/client");
  const { signInWithEmail, signUpWithEmail, translateAuthError } = await import("../src/services/authService");

  // Traduções de erro de rede/DNS, timeout e configurações do provedor
  assert.ok(translateAuthError("Failed to fetch").includes("Não foi possível conectar"));
  assert.ok(translateAuthError("fetch failed").includes("Não foi possível conectar"));
  assert.ok(translateAuthError("NetworkError when attempting to fetch resource").includes("Não foi possível conectar"));
  assert.ok(translateAuthError("getaddrinfo ENOTFOUND example.supabase.co").includes("Não foi possível conectar"));
  assert.ok(translateAuthError("Tempo limite de conexão (Timeout)").includes("demorou para responder"));
  assert.ok(translateAuthError("AbortError: The operation was aborted").includes("demorou para responder"));
  assert.ok(translateAuthError("Signup is disabled").includes("cadastro de novas contas está desativado"));
  assert.ok(translateAuthError("Email logins are disabled").includes("login com e-mail e senha está desativado"));
  assert.equal(translateAuthError("Invalid login credentials"), "E-mail ou senha incorretos.");
  assert.ok(translateAuthError("Email not confirmed").includes("ainda não foi confirmado"));
  assert.ok(translateAuthError("User already registered").includes("Já existe uma conta cadastrada"));
  assert.ok(translateAuthError("Password should be at least 6 characters").includes("pelo menos 6 caracteres"));

  // signInWithEmail e signUpWithEmail capturam rejeições de Promise sem travar o fluxo
  const storage = installMockBrowserStorage();
  setSupabaseClientForTest({
    auth: {
      async signInWithPassword() {
        throw new TypeError("Failed to fetch");
      },
      async signUp() {
        throw new Error("getaddrinfo ENOTFOUND invalid-host.supabase.co");
      }
    }
  } as unknown as SupabaseClient<Database>);

  try {
    const loginErr = await signInWithEmail("teste@confeitaria.com", "123456");
    assert.equal(loginErr.session, null);
    assert.ok(loginErr.error?.includes("Não foi possível conectar"));

    const signupErr = await signUpWithEmail("teste@confeitaria.com", "123456");
    assert.equal(signupErr.session, null);
    assert.ok(signupErr.error?.includes("Não foi possível conectar"));
  } finally {
    setSupabaseClientForTest(undefined);
    storage.restore();
  }

  // fetchWithTimeout propaga sinal de abortamento e limpa recursos sem travar
  const originalFetch = globalThis.fetch;
  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
    return new Promise<Response>((_resolve, reject) => {
      if (init?.signal?.aborted) {
        reject(new Error("AbortError: signal aborted"));
        return;
      }
      init?.signal?.addEventListener(
        "abort",
        () => {
          reject(new Error("AbortError: signal aborted"));
        },
        { once: true }
      );
    });
  }) as typeof fetch;

  try {
    const extController = new AbortController();
    setTimeout(() => extController.abort(), 10);
    await assert.rejects(
      () => fetchWithTimeout("https://example.supabase.co/auth/v1/settings", { signal: extController.signal }),
      /AbortError/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(ACTIVE_DATA_MODE, "local");
  assert.equal(isLocalDataMode(), true);
});


