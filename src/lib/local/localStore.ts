import type {
  CustomerRecord,
  DeliveryRecord,
  Establishment,
  EstablishmentSettingsRecord,
  ExpenseRecord,
  InventoryAlertView,
  InventoryItemRecord,
  MonthlyFinancialSummaryView,
  OrderFinancialSummaryView,
  OrderItemRecord,
  OrderPaymentStatus,
  OrderRecord,
  PaymentRecord,
  ProductRecord,
  ProductionTaskRecord,
  StockLevel
} from "../../types/database";
import { DEFAULT_LOCAL_ACCOUNT_ID } from "../dataMode";

export type LocalDatabaseSnapshot = {
  version: number;
  establishments: Establishment[];
  establishment_settings: EstablishmentSettingsRecord[];
  customers: CustomerRecord[];
  products: ProductRecord[];
  inventory_items: InventoryItemRecord[];
  orders: OrderRecord[];
  order_items: OrderItemRecord[];
  payments: PaymentRecord[];
  expenses: ExpenseRecord[];
  production_tasks: ProductionTaskRecord[];
  deliveries: DeliveryRecord[];
};

const DB_NAME = "encomenda_facil_local_db";
const DB_VERSION = 1;
const STORE_NAME = "workspace";
const SNAPSHOT_KEY = "snapshot_v1";
const FALLBACK_STORAGE_KEY = "encomenda_facil:local_snapshot_v1";

function createEmptySnapshot(): LocalDatabaseSnapshot {
  return {
    version: 1,
    establishments: [],
    establishment_settings: [],
    customers: [],
    products: [],
    inventory_items: [],
    orders: [],
    order_items: [],
    payments: [],
    expenses: [],
    production_tasks: [],
    deliveries: []
  };
}

function normalizeSnapshot(raw: Partial<LocalDatabaseSnapshot> | null | undefined): LocalDatabaseSnapshot {
  const empty = createEmptySnapshot();
  if (!raw || typeof raw !== "object") return empty;
  return {
    version: 1,
    establishments: Array.isArray(raw.establishments) ? raw.establishments : [],
    establishment_settings: Array.isArray(raw.establishment_settings) ? raw.establishment_settings : [],
    customers: Array.isArray(raw.customers) ? raw.customers : [],
    products: Array.isArray(raw.products) ? raw.products : [],
    inventory_items: Array.isArray(raw.inventory_items) ? raw.inventory_items : [],
    orders: Array.isArray(raw.orders) ? raw.orders : [],
    order_items: Array.isArray(raw.order_items) ? raw.order_items : [],
    payments: Array.isArray(raw.payments) ? raw.payments : [],
    expenses: Array.isArray(raw.expenses) ? raw.expenses : [],
    production_tasks: Array.isArray(raw.production_tasks) ? raw.production_tasks : [],
    deliveries: Array.isArray(raw.deliveries) ? raw.deliveries : []
  };
}

let memorySnapshot: LocalDatabaseSnapshot | null = null;
let operationQueue: Promise<unknown> = Promise.resolve();

function hasIndexedDb(): boolean {
  return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
}

function openIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Falha ao abrir IndexedDB local."));
  });
}

async function readFromIndexedDb(): Promise<LocalDatabaseSnapshot | null> {
  const db = await openIndexedDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(SNAPSHOT_KEY);
      req.onsuccess = () => {
        if (!req.result) {
          resolve(null);
          return;
        }
        resolve(normalizeSnapshot(req.result as Partial<LocalDatabaseSnapshot>));
      };
      req.onerror = () => reject(req.error ?? new Error("Falha ao ler IndexedDB local."));
    });
  } finally {
    db.close();
  }
}

async function writeToIndexedDb(snapshot: LocalDatabaseSnapshot): Promise<void> {
  const db = await openIndexedDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(snapshot, SNAPSHOT_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error("Falha ao gravar no IndexedDB local."));
    });
  } finally {
    db.close();
  }
}

function readFromLocalStorage(): LocalDatabaseSnapshot | null {
  if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(FALLBACK_STORAGE_KEY);
    if (!raw) return null;
    return normalizeSnapshot(JSON.parse(raw) as Partial<LocalDatabaseSnapshot>);
  } catch {
    return null;
  }
}

function writeToLocalStorage(snapshot: LocalDatabaseSnapshot): void {
  if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignora limite de quota no backup secundário quando IndexedDB já salvou
  }
}

async function loadSnapshot(): Promise<LocalDatabaseSnapshot> {
  if (memorySnapshot) {
    return structuredClone(memorySnapshot);
  }

  if (hasIndexedDb()) {
    try {
      const idbData = await readFromIndexedDb();
      if (idbData) {
        memorySnapshot = idbData;
        return structuredClone(memorySnapshot);
      }
    } catch {
      // Continua para fallback localStorage / memória
    }
  }

  const lsData = readFromLocalStorage();
  if (lsData) {
    memorySnapshot = lsData;
    if (hasIndexedDb()) {
      try {
        await writeToIndexedDb(lsData);
      } catch {
        // Ignora erro ao migrar para IndexedDB
      }
    }
    return structuredClone(memorySnapshot);
  }

  memorySnapshot = createEmptySnapshot();
  return structuredClone(memorySnapshot);
}

async function persistSnapshot(snapshot: LocalDatabaseSnapshot): Promise<void> {
  const normalized = normalizeSnapshot(snapshot);
  memorySnapshot = structuredClone(normalized);

  let indexedDbSaved = false;
  if (hasIndexedDb()) {
    try {
      await writeToIndexedDb(normalized);
      indexedDbSaved = true;
    } catch {
      indexedDbSaved = false;
    }
  }

  writeToLocalStorage(normalized);

  if (!indexedDbSaved && typeof window !== "undefined" && typeof window.localStorage === "undefined") {
    throw new Error("Não foi possível salvar os dados localmente no navegador.");
  }
}

export function enqueueLocalRead<T>(fn: (db: LocalDatabaseSnapshot) => T | Promise<T>): Promise<T> {
  const next = operationQueue.then(async () => {
    const db = await loadSnapshot();
    return fn(db);
  });
  operationQueue = next.catch(() => undefined);
  return next;
}

export function enqueueLocalWrite<T>(fn: (db: LocalDatabaseSnapshot) => T | Promise<T>): Promise<T> {
  const next = operationQueue.then(async () => {
    const db = await loadSnapshot();
    const result = await fn(db);
    await persistSnapshot(db);
    return result;
  });
  operationQueue = next.catch(() => undefined);
  return next;
}

/**
 * Apenas para suíte de testes automatizados (node:test).
 */
export function resetLocalStoreForTest(seed?: Partial<LocalDatabaseSnapshot>): void {
  memorySnapshot = seed ? normalizeSnapshot(seed) : null;
  operationQueue = Promise.resolve();
}

export function getLocalSnapshotForTest(): LocalDatabaseSnapshot {
  return structuredClone(memorySnapshot ?? createEmptySnapshot());
}

export function generateLocalUuid(): string {
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, char => {
    const r = Math.floor(Math.random() * 16);
    const v = char === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function roundMoney(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function computeStockLevel(
  quantity: number,
  minQuantity: number,
  maxQuantity: number | null
): StockLevel {
  const qty = Number(quantity) || 0;
  const min = Number(minQuantity) || 0;
  const max = maxQuantity !== null && maxQuantity !== undefined ? Number(maxQuantity) : null;
  if (qty <= 0 || (min > 0 && qty <= min * 0.5)) {
    return "critical";
  }
  if (qty <= min) {
    return "low";
  }
  if (max !== null && max > 0 && qty > max) {
    return "overstock";
  }
  return "ok";
}

export function stockAlertLabel(level: StockLevel): string {
  switch (level) {
    case "critical":
      return "Estoque crítico";
    case "low":
      return "Estoque baixo";
    case "overstock":
      return "Acima do máximo";
    default:
      return "Estoque adequado";
  }
}

export function recalculateOrderTotals(db: LocalDatabaseSnapshot, orderId: string): OrderRecord | null {
  const order = db.orders.find(o => o.id === orderId);
  if (!order) return null;

  const items = db.order_items.filter(i => i.order_id === orderId);
  if (items.length > 0) {
    order.amount = roundMoney(items.reduce((sum, i) => sum + Number(i.subtotal), 0));
    order.total_cost = roundMoney(items.reduce((sum, i) => sum + Number(i.total_cost), 0));
  } else {
    order.amount = roundMoney(Math.max(0, Number(order.amount) || 0));
    order.total_cost = roundMoney(Math.max(0, Number(order.total_cost) || 0));
  }

  const paidTotal = roundMoney(
    db.payments
      .filter(p => p.order_id === orderId && p.status === "Pago")
      .reduce((sum, p) => sum + Number(p.amount), 0)
  );

  order.paid_amount = paidTotal;
  order.pending_amount = roundMoney(Math.max(0, order.amount - paidTotal));

  let payStatus: OrderPaymentStatus = "Pendente";
  if (order.amount > 0 && paidTotal >= order.amount - 0.001) {
    payStatus = "Pago";
  } else if (paidTotal > 0) {
    payStatus = "Parcial";
  }
  order.payment_status = payStatus;
  order.updated_at = nowIso();
  return order;
}

export function recalculateCustomerStats(db: LocalDatabaseSnapshot, establishmentId: string): void {
  const estOrders = db.orders.filter(o => o.establishment_id === establishmentId);
  const statsByCustomer = new Map<string, { count: number; spent: number }>();

  for (const ord of estOrders) {
    if (!ord.customer_id) continue;
    const prev = statsByCustomer.get(ord.customer_id) ?? { count: 0, spent: 0 };
    statsByCustomer.set(ord.customer_id, {
      count: prev.count + 1,
      spent: roundMoney(prev.spent + Number(ord.amount))
    });
  }

  for (const customer of db.customers) {
    if (customer.establishment_id !== establishmentId) continue;
    const stats = statsByCustomer.get(customer.id) ?? { count: 0, spent: 0 };
    customer.total_orders = stats.count;
    customer.total_spent = stats.spent;
  }
}

export function buildInventoryAlerts(
  db: LocalDatabaseSnapshot,
  establishmentId: string
): InventoryAlertView[] {
  const productById = new Map(
    db.products.filter(p => p.establishment_id === establishmentId).map(p => [p.id, p])
  );

  return db.inventory_items
    .filter(inv => inv.establishment_id === establishmentId && inv.level !== "ok")
    .map(inv => {
      const prod = productById.get(inv.product_id);
      if (!prod) return null;
      return {
        id: inv.id,
        establishment_id: establishmentId,
        product_id: prod.id,
        product_name: prod.name,
        category: prod.category,
        unit: prod.unit,
        quantity: inv.quantity,
        min_quantity: inv.min_quantity,
        max_quantity: inv.max_quantity,
        level: inv.level,
        alert_label: stockAlertLabel(inv.level),
        updated_at: inv.updated_at
      } satisfies InventoryAlertView;
    })
    .filter((row): row is InventoryAlertView => row !== null)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function buildOrderFinancialSummaries(
  db: LocalDatabaseSnapshot,
  establishmentId: string
): OrderFinancialSummaryView[] {
  return db.orders
    .filter(o => o.establishment_id === establishmentId)
    .map(o => ({
      order_id: o.id,
      establishment_id: o.establishment_id,
      code: o.code,
      customer_name: o.customer_name,
      delivery_date: o.delivery_date,
      order_status: o.status,
      total_amount: roundMoney(o.amount),
      total_cost: roundMoney(o.total_cost),
      gross_profit: roundMoney(o.amount - o.total_cost),
      paid_amount: roundMoney(o.paid_amount),
      pending_amount: roundMoney(o.pending_amount),
      payment_status: o.payment_status
    }))
    .sort((a, b) => b.delivery_date.localeCompare(a.delivery_date));
}

export function buildMonthlyFinancialSummaries(
  db: LocalDatabaseSnapshot,
  establishmentId: string
): MonthlyFinancialSummaryView[] {
  const byMonth = new Map<
    string,
    {
      revenue: number;
      received: number;
      pending: number;
      productCost: number;
      expenses: number;
    }
  >();

  const ensureMonth = (monthKey: string) => {
    let entry = byMonth.get(monthKey);
    if (!entry) {
      entry = { revenue: 0, received: 0, pending: 0, productCost: 0, expenses: 0 };
      byMonth.set(monthKey, entry);
    }
    return entry;
  };

  for (const ord of db.orders) {
    if (ord.establishment_id !== establishmentId) continue;
    const month = `${ord.delivery_date.slice(0, 7)}-01`;
    const entry = ensureMonth(month);
    entry.revenue = roundMoney(entry.revenue + Number(ord.amount));
    entry.received = roundMoney(entry.received + Number(ord.paid_amount));
    entry.pending = roundMoney(entry.pending + Number(ord.pending_amount));
    entry.productCost = roundMoney(entry.productCost + Number(ord.total_cost));
  }

  for (const exp of db.expenses) {
    if (exp.establishment_id !== establishmentId) continue;
    const month = `${exp.expense_date.slice(0, 7)}-01`;
    const entry = ensureMonth(month);
    entry.expenses = roundMoney(entry.expenses + Number(exp.amount));
  }

  return Array.from(byMonth.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([period_month, vals]) => ({
      establishment_id: establishmentId,
      period_month,
      total_revenue: vals.revenue,
      total_received: vals.received,
      total_pending: vals.pending,
      total_product_cost: vals.productCost,
      total_expenses: vals.expenses,
      net_profit: roundMoney(vals.revenue - vals.productCost - vals.expenses)
    }));
}

export function ensureDefaultLocalEstablishmentRecord(
  db: LocalDatabaseSnapshot,
  userId = DEFAULT_LOCAL_ACCOUNT_ID,
  defaultName = "Encomenda Fácil"
): Establishment {
  if (db.establishments.length > 0) {
    return db.establishments[0];
  }
  const cleanName = defaultName.trim() || "Encomenda Fácil";
  const ts = nowIso();
  const est: Establishment = {
    id: generateLocalUuid(),
    name: cleanName,
    slug: "encomenda-facil-local",
    owner_id: userId,
    created_at: ts,
    updated_at: ts
  };
  db.establishments.push(est);
  db.establishment_settings.push({
    id: generateLocalUuid(),
    establishment_id: est.id,
    shop_name: cleanName,
    whatsapp: null,
    email: null,
    seasonal_decor_enabled: true,
    updated_at: ts
  });
  return est;
}
