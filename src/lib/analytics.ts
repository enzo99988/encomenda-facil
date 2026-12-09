import type { ProductWithInventory } from "../services";
import type {
  DeliveryRecord,
  ExpenseRecord,
  InventoryAlertView,
  MonthlyFinancialSummaryView,
  OrderFinancialSummaryView,
  OrderRecord,
  OrderStatus
} from "../types/database";

export type DashboardSalesRange = "week" | "last7";
export type ReportPeriodKey = "7d" | "30d" | "month" | "all";

const WEEK_DAYS_PT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"] as const;

export function getLocalDateIso(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDaysIso(baseDate: Date, deltaDays: number): string {
  const copy = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
  copy.setDate(copy.getDate() + deltaDays);
  return getLocalDateIso(copy);
}

export function formatTodayTopbarLabel(date = new Date()): string {
  const raw = date.toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long"
  });
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function formatTodayCardDate(date = new Date()): string {
  return date.toLocaleDateString("pt-BR", {
    day: "numeric",
    month: "long",
    year: "numeric"
  });
}

export function getGreetingByHour(date = new Date()): string {
  const h = date.getHours();
  if (h < 12) return "Bom dia! ☀️";
  if (h < 18) return "Boa tarde! 🌤️";
  return "Boa noite! 🌙";
}

export function isValidUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value.trim()
  );
}

export function isValidEmailFormat(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

export function isValidPhoneFormat(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (/[a-zA-Z]/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15;
}

export function computeInventorySummary(products: ProductWithInventory[]) {
  const totalItems = products.length;
  const alertItems = products.filter(p => p.inventory && p.inventory.level !== "ok").length;
  const lowOrCriticalCount = products.filter(
    p => p.inventory && (p.inventory.level === "low" || p.inventory.level === "critical")
  ).length;
  const overstockCount = products.filter(
    p => p.inventory && p.inventory.level === "overstock"
  ).length;
  const stockValue = products.reduce((sum, item) => {
    const qty = Number(item.inventory?.quantity ?? 0);
    const cost = Number(item.product.cost_price ?? 0);
    return sum + qty * cost;
  }, 0);

  return {
    totalItems,
    alertItems,
    lowOrCriticalCount,
    overstockCount,
    stockValue
  };
}

export function computeDashboardMetrics(
  orders: OrderRecord[],
  deliveries: DeliveryRecord[],
  products: ProductWithInventory[],
  inventoryAlerts: InventoryAlertView[],
  salesRange: DashboardSalesRange,
  now = new Date()
) {
  const todayIso = getLocalDateIso(now);
  const currentMonthPrefix = todayIso.slice(0, 7);

  const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prevMonthPrefix = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, "0")}`;

  const currentMonthOrders = orders.filter(o => (o.delivery_date ?? "").startsWith(currentMonthPrefix));
  const prevMonthOrders = orders.filter(o => (o.delivery_date ?? "").startsWith(prevMonthPrefix));

  const monthSales = currentMonthOrders.reduce((s, o) => s + Number(o.amount), 0);
  const prevMonthSales = prevMonthOrders.reduce((s, o) => s + Number(o.amount), 0);

  let monthSalesNote = `${currentMonthOrders.length} ${currentMonthOrders.length === 1 ? "pedido" : "pedidos"} neste mês`;
  if (prevMonthSales > 0) {
    const pct = ((monthSales - prevMonthSales) / prevMonthSales) * 100;
    const sign = pct >= 0 ? "+" : "";
    monthSalesNote = `${sign}${pct.toFixed(1).replace(".", ",")}% em relação ao mês passado`;
  }

  // Semana atual (Seg -> Dom)
  const dayOfWeek = now.getDay(); // 0=Dom..6=Sab
  const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const weekStartIso = addDaysIso(now, mondayOffset);
  const weekEndIso = addDaysIso(now, mondayOffset + 6);
  const weekOrders = orders.filter(
    o => (o.delivery_date ?? "") >= weekStartIso && (o.delivery_date ?? "") <= weekEndIso
  );

  const inProductionOrders = orders.filter(o => o.status === "Em produção");
  const dueTodayAttention = orders.filter(
    o => o.delivery_date === todayIso && o.status !== "Entregue"
  ).length;

  const upcomingDeliveries = deliveries
    .filter(d => d.status !== "Entregue" && d.status !== "Cancelada" && (d.scheduled_date ?? "") >= todayIso)
    .sort((a, b) =>
      `${a.scheduled_date ?? ""} ${a.scheduled_time ?? "10:00"}`.localeCompare(
        `${b.scheduled_date ?? ""} ${b.scheduled_time ?? "10:00"}`
      )
    );

  const nextDelivery = upcomingDeliveries[0] ?? null;
  const nextDeliveryTime = (nextDelivery?.scheduled_time ?? "10:00").slice(0, 5);
  const nextDeliveryNote = nextDelivery
    ? nextDelivery.scheduled_date === todayIso
      ? `Próxima entrega hoje às ${nextDeliveryTime}`
      : `Próxima em ${new Date(nextDelivery.scheduled_date + "T12:00:00").toLocaleDateString("pt-BR")} às ${nextDeliveryTime}`
    : "Nenhuma entrega agendada";

  // Gráfico de vendas
  const dayStartOffset = salesRange === "week" ? mondayOffset : -6;
  const salesPoints: { day: string; value: number }[] = [];
  for (let i = 0; i < 7; i++) {
    const targetIso = addDaysIso(now, dayStartOffset + i);
    const targetDate = new Date(targetIso + "T12:00:00");
    const label = WEEK_DAYS_PT[targetDate.getDay()];
    const totalDay = orders
      .filter(o => o.delivery_date === targetIso)
      .reduce((sum, o) => sum + Number(o.amount), 0);
    salesPoints.push({ day: label, value: Number(totalDay.toFixed(2)) });
  }

  const chartTotal = salesPoints.reduce((s, p) => s + p.value, 0);
  const prevRangeStartOffset = dayStartOffset - 7;
  const prevRangeStartIso = addDaysIso(now, prevRangeStartOffset);
  const prevRangeEndIso = addDaysIso(now, dayStartOffset - 1);
  const prevChartTotal = orders
    .filter(o => o.delivery_date >= prevRangeStartIso && o.delivery_date <= prevRangeEndIso)
    .reduce((s, o) => s + Number(o.amount), 0);

  let chartTrendLabel = `${salesPoints.filter(p => p.value > 0).length} dias com pedidos`;
  if (prevChartTotal > 0) {
    const diff = ((chartTotal - prevChartTotal) / prevChartTotal) * 100;
    chartTrendLabel = `${diff >= 0 ? "+" : ""}${diff.toFixed(1).replace(".", ",")}%`;
  }

  // Resumo de hoje
  const todayOrders = orders.filter(o => o.delivery_date === todayIso);
  const todayConfirmed = todayOrders.filter(o => o.status === "Confirmado").length;
  const todayProduction = todayOrders.filter(o => o.status === "Em produção").length;
  const todayReady = todayOrders.filter(o => o.status === "Pronto").length;

  // Alertas de estoque (view + fallback sobre dbProducts)
  const alerts =
    inventoryAlerts.length > 0
      ? inventoryAlerts
      : products
          .filter(p => p.inventory && p.inventory.level !== "ok")
          .map(p => ({
            id: p.inventory!.id,
            establishment_id: p.product.establishment_id,
            product_id: p.product.id,
            product_name: p.product.name,
            category: p.product.category,
            unit: p.product.unit,
            quantity: p.inventory!.quantity,
            min_quantity: p.inventory!.min_quantity,
            max_quantity: p.inventory!.max_quantity,
            level: p.inventory!.level,
            alert_label:
              p.inventory!.level === "critical"
                ? "Estoque crítico"
                : p.inventory!.level === "low"
                ? "Estoque baixo"
                : "Acima do máximo",
            updated_at: p.inventory!.updated_at
          }));

  return {
    todayIso,
    monthSales,
    monthSalesNote,
    totalOrdersCount: orders.length,
    weekOrdersCount: weekOrders.length,
    inProductionCount: inProductionOrders.length,
    dueTodayAttention,
    upcomingDeliveriesCount: upcomingDeliveries.length,
    nextDeliveryNote,
    salesPoints,
    chartTotal,
    chartTrendLabel,
    todayTotal: todayOrders.length,
    todayConfirmed,
    todayProduction,
    todayReady,
    stockAlerts: alerts
  };
}

function buildDailySeriesFromRange(
  orders: OrderRecord[],
  startIso: string,
  endIso: string,
  useWeekdayLabels: boolean
): { day: string; value: number; count: number }[] {
  const byDate = new Map<string, { value: number; count: number }>();
  for (const o of orders) {
    const prev = byDate.get(o.delivery_date) ?? { value: 0, count: 0 };
    byDate.set(o.delivery_date, {
      value: prev.value + Number(o.amount),
      count: prev.count + 1
    });
  }

  const points: { day: string; value: number; count: number }[] = [];
  const cursor = new Date(`${startIso}T12:00:00`);
  const end = new Date(`${endIso}T12:00:00`);

  let safety = 0;
  while (cursor <= end && safety < 400) {
    const iso = getLocalDateIso(cursor);
    const label = useWeekdayLabels
      ? WEEK_DAYS_PT[cursor.getDay()]
      : cursor.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
    const entry = byDate.get(iso) ?? { value: 0, count: 0 };
    points.push({
      day: label,
      value: Number(entry.value.toFixed(2)),
      count: entry.count
    });
    cursor.setDate(cursor.getDate() + 1);
    safety++;
  }
  return points;
}

export function computeReportMetrics(
  orders: OrderRecord[],
  expenses: ExpenseRecord[],
  monthlySummaries: MonthlyFinancialSummaryView[],
  orderSummaries: OrderFinancialSummaryView[],
  period: ReportPeriodKey,
  now = new Date()
) {
  const todayIso = getLocalDateIso(now);
  const monthPrefix = todayIso.slice(0, 7);

  const inPeriod = (isoDate: string): boolean => {
    if (period === "all") return true;
    if (period === "month") return isoDate.startsWith(monthPrefix);
    const days = period === "7d" ? 6 : 29;
    const minIso = addDaysIso(now, -days);
    return isoDate >= minIso && isoDate <= todayIso;
  };

  const filteredOrders = orders.filter(o => inPeriod(o.delivery_date));
  const filteredExpenses = expenses.filter(e => inPeriod(e.expense_date));
  const filteredOrderSummaries = orderSummaries.filter(s => inPeriod(s.delivery_date));

  const revenue = filteredOrders.reduce((s, o) => s + Number(o.amount), 0);
  const received = filteredOrders.reduce((s, o) => s + Number(o.paid_amount), 0);
  const pending = filteredOrders.reduce((s, o) => s + Number(o.pending_amount), 0);
  const productCost = filteredOrders.reduce((s, o) => s + Number(o.total_cost), 0);
  const expensesTotal = filteredExpenses.reduce((s, e) => s + Number(e.amount), 0);
  const netProfit = revenue - productCost - expensesTotal;

  const completedCount = filteredOrders.filter(o => o.status === "Entregue").length;
  const averageTicket = filteredOrders.length > 0 ? revenue / filteredOrders.length : 0;

  let dailySeries: { day: string; value: number; count: number }[] = [];
  if (period === "7d") {
    dailySeries = buildDailySeriesFromRange(filteredOrders, addDaysIso(now, -6), todayIso, true);
  } else if (period === "30d") {
    dailySeries = buildDailySeriesFromRange(filteredOrders, addDaysIso(now, -29), todayIso, false);
  } else if (period === "month") {
    const monthStartIso = `${monthPrefix}-01`;
    const maxOrderIso = filteredOrders.reduce(
      (max, o) => (o.delivery_date > max ? o.delivery_date : max),
      todayIso
    );
    dailySeries = buildDailySeriesFromRange(filteredOrders, monthStartIso, maxOrderIso, false);
  } else {
    if (filteredOrders.length === 0) {
      dailySeries = buildDailySeriesFromRange([], addDaysIso(now, -6), todayIso, true);
    } else {
      const sortedDates = Array.from(new Set(filteredOrders.map(o => o.delivery_date))).sort();
      const minDate = sortedDates[0];
      const maxDate = sortedDates[sortedDates.length - 1];
      const spanDays = Math.round(
        (new Date(`${maxDate}T12:00:00`).getTime() - new Date(`${minDate}T12:00:00`).getTime()) /
          (1000 * 60 * 60 * 24)
      );

      if (spanDays <= 45) {
        dailySeries = buildDailySeriesFromRange(filteredOrders, minDate, maxDate, false);
      } else {
        const byMonth = new Map<string, { value: number; count: number }>();
        for (const o of filteredOrders) {
          const monthKey = o.delivery_date.slice(0, 7);
          const prev = byMonth.get(monthKey) ?? { value: 0, count: 0 };
          byMonth.set(monthKey, {
            value: prev.value + Number(o.amount),
            count: prev.count + 1
          });
        }
        dailySeries = Array.from(byMonth.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([monthKey, entry]) => {
            const dt = new Date(`${monthKey}-15T12:00:00`);
            const label = dt.toLocaleDateString("pt-BR", { month: "short", year: "2-digit" });
            return {
              day: label,
              value: Number(entry.value.toFixed(2)),
              count: entry.count
            };
          });
      }
    }
  }

  const dailyRevenue = dailySeries.map(({ day, value }) => ({ day, value }));
  const dailyOrders = dailySeries.map(({ day, count }) => ({ day, value: count }));

  const statuses: OrderStatus[] = ["Confirmado", "Em produção", "Pronto", "Entregue"];
  const statusBreakdown = statuses.map(st => ({
    name:
      st === "Confirmado"
        ? "Confirmados"
        : st === "Em produção"
        ? "Em produção"
        : st === "Pronto"
        ? "Prontos"
        : "Entregues",
    value: filteredOrders.filter(o => o.status === st).length
  }));

  const currentMonthSummary =
    monthlySummaries.find(m => m.period_month.startsWith(monthPrefix)) ?? null;

  return {
    filteredOrders,
    filteredExpenses,
    filteredOrderSummaries,
    revenue,
    received,
    pending,
    productCost,
    expensesTotal,
    netProfit,
    completedCount,
    averageTicket,
    dailyRevenue,
    dailyOrders,
    statusBreakdown,
    currentMonthSummary
  };
}
