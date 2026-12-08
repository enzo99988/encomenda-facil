import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  LayoutDashboard, ClipboardList, Truck, ChefHat, Package, Users, ChartNoAxesCombined,
  Settings, Search, Bell, Plus, Download, ChevronDown, CalendarDays, Clock3,
  TrendingUp, ArrowUpRight, MoreHorizontal, Menu, X, CakeSlice, AlertTriangle,
  CheckCircle2, CircleDollarSign, ShoppingBag, CalendarCheck, Filter,
  Phone, Store, UserRound, Save, PackageCheck, Sparkles, LogOut, Lock, Trash2, Copy, UsersRound,
  Pencil, Check, ArrowLeftRight
} from "lucide-react";
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid,
  BarChart, Bar, PieChart, Pie, Cell
} from "recharts";
import type { User } from "@supabase/supabase-js";
import {
  addDaysIso,
  computeDashboardMetrics,
  computeInventorySummary,
  computeReportMetrics,
  formatTodayCardDate,
  formatTodayTopbarLabel,
  getGreetingByHour,
  getLocalDateIso,
  isValidEmailFormat,
  isValidPhoneFormat,
  isValidUuid,
  type DashboardSalesRange,
  type ReportPeriodKey
} from "../lib/analytics";
import { getSupabaseClient, isSupabaseConfigured } from "../lib/supabase/client";
import type {
  CustomerRecord,
  DeliveryRecord,
  DeliveryStatus,
  Establishment,
  EstablishmentMemberRecord,
  EstablishmentRole,
  ExpenseRecord,
  InventoryAlertView,
  MonthlyFinancialSummaryView,
  OrderFinancialSummaryView,
  OrderItemRecord,
  OrderRecord,
  OrderStatus,
  PaymentRecord,
  ProductionStage,
  ProductionTaskRecord,
  StockLevel
} from "../types/database";
import {
  addEstablishmentMember,
  createEstablishment,
  createOrder as createSupabaseOrder,
  ensureUserEstablishment,
  getEstablishmentRole,
  getEstablishmentSettings,
  listCustomers,
  listDeliveries,
  listEstablishmentMembers,
  listExpenses,
  listInventoryAlerts,
  listMonthlyFinancialSummaries,
  listOrderFinancialSummaries,
  listOrderItems,
  listOrders as listSupabaseOrders,
  listPayments,
  listProductionTasks,
  listProductsWithInventory,
  listUserEstablishments,
  orderStatusToProductionStage,
  parseAuthCallbackFromUrl,
  productionStageToOrderStatus,
  removeEstablishmentMember,
  saveEstablishmentSettings,
  sendPasswordReset,
  signInWithEmail,
  signOutUser,
  signUpWithEmail,
  updateDelivery,
  updateEstablishmentMemberRole,
  updateInventoryQuantity,
  updateOrderStatus as updateSupabaseOrderStatus,
  updateProductionStage,
  updateUserPassword,
  upsertProductionTaskForOrder,
  type NewOrderItemInput,
  type ProductWithInventory,
  type ServiceResult
} from "../services";
import { OrderDetailsModal } from "./OrderDetailsModal";
import { DeliveryModal } from "./DeliveryModal";
import { ProductInventoryModal } from "./ProductInventoryModal";
import { CustomerModal } from "./CustomerModal";
import { ExpenseModal } from "./ExpenseModal";
import { StockMovementModal } from "./StockMovementModal";
import { ProductionTaskModal } from "./ProductionTaskModal";

type Page =
  | "Dashboard"
  | "Pedidos"
  | "Entregas"
  | "Produção"
  | "Produtos e estoque"
  | "Clientes"
  | "Relatórios"
  | "Configurações";

/* Decoração natalina sazonal: altere para false ou remova o componente SeasonalDecor para desativar futuramente. */
const SHOW_SEASONAL_DECOR = true;

type ShopSettings = {
  shopName: string;
  whatsapp: string;
  email: string;
};

const DEFAULT_SETTINGS: ShopSettings = {
  shopName: "Encomenda Fácil",
  whatsapp: "",
  email: ""
};

const ROLE_LABELS: Record<EstablishmentRole, string> = {
  owner: "Proprietário",
  manager: "Gerente",
  staff: "Equipe"
};

function getBrandInitials(name: string): string {
  const ignored = new Set(["de", "da", "do", "das", "dos", "com", "e", "em"]);
  const words = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "EF";
  const significant = words.filter(w => !ignored.has(w.toLowerCase()));
  const pool = significant.length >= 2 ? significant : words;
  if (pool.length === 1) return pool[0].slice(0, 2).toUpperCase();
  return `${pool[0][0]}${pool[1][0]}`.toUpperCase();
}

const ACTIVE_ESTABLISHMENT_STORAGE_PREFIX = "encomenda_facil:active_establishment:";

function readSavedEstablishmentId(userId: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    const val = window.localStorage.getItem(`${ACTIVE_ESTABLISHMENT_STORAGE_PREFIX}${userId}`);
    return val && isValidUuid(val) ? val : null;
  } catch {
    return null;
  }
}

function saveActiveEstablishmentId(userId: string, establishmentId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${ACTIVE_ESTABLISHMENT_STORAGE_PREFIX}${userId}`, establishmentId);
  } catch {
    // Ignora falha de armazenamento em navegação restrita
  }
}

function clearSavedEstablishmentId(userId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(`${ACTIVE_ESTABLISHMENT_STORAGE_PREFIX}${userId}`);
  } catch {
    // Ignora falha de armazenamento em navegação restrita
  }
}

const nav: { name: Page; icon: typeof LayoutDashboard }[] = [
  { name: "Dashboard", icon: LayoutDashboard },
  { name: "Pedidos", icon: ClipboardList },
  { name: "Entregas", icon: Truck },
  { name: "Produção", icon: ChefHat },
  { name: "Produtos e estoque", icon: Package },
  { name: "Clientes", icon: Users },
  { name: "Relatórios", icon: ChartNoAxesCombined },
  { name: "Configurações", icon: Settings }
];

const REPORT_PERIOD_LABELS: Record<ReportPeriodKey, string> = {
  "7d": "Últimos 7 dias",
  "30d": "Últimos 30 dias",
  month: "Este mês",
  all: "Todo o período"
};

const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dateBR = (s: string) => new Date(s + "T12:00:00").toLocaleDateString("pt-BR");

const customerAvatarTones = ["tone-cream", "tone-caramel", "tone-beige"] as const;

function SeasonalDecor() {
  return (
    <span className="seasonal-decor" aria-hidden="true" title="Edição especial de fim de ano">
      <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
        <path d="M14 3.5L14.8 5.2L16.6 5.4L15.2 6.6L15.6 8.4L14 7.5L12.4 8.4L12.8 6.6L11.4 5.4L13.2 5.2L14 3.5Z" fill="#E3BC7E" />
        <path d="M14 8.5L19.5 14.5H16.6L21 19.5H17.2L22 24H6L10.8 19.5H7L11.4 14.5H8.5L14 8.5Z" fill="#789477" fillOpacity="0.88" stroke="#A6C0A4" strokeWidth="0.7" strokeLinejoin="round" />
        <rect x="12.7" y="24" width="2.6" height="2.4" rx="0.6" fill="#C69A5B" />
        <circle cx="13.2" cy="14" r="0.9" fill="#E9C78F" />
        <circle cx="15.8" cy="17.8" r="0.95" fill="#D47E72" />
        <circle cx="11.3" cy="21" r="0.95" fill="#E9C78F" />
      </svg>
    </span>
  );
}

function Status({ value }: { value: string }) {
  const cls =
    value === "Entregue" ||
    value === "Pronto" ||
    value === "Prontos" ||
    value === "Ativo" ||
    value === "Conectado" ||
    value === "Pago"
      ? "green"
      : value === "Em produção" ||
        value === "Em rota" ||
        value === "Parcial" ||
        value === "Tabelas pendentes"
      ? "amber"
      : "brown";
  return (
    <span className={`status ${cls}`}>
      <span className="status-dot" aria-hidden="true" />
      {value}
    </span>
  );
}

function SectionTitle({ title, subtitle, action }: { title: string; subtitle: string; action?: ReactNode }) {
  return (
    <div className="section-title">
      <div>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {action}
    </div>
  );
}

function Metric({
  label,
  value,
  note,
  icon: Icon,
  tone = "brown"
}: {
  label: string;
  value: string;
  note: string;
  icon: typeof LayoutDashboard;
  tone?: string;
}) {
  return (
    <div className="metric card">
      <div className="metric-top">
        <span>{label}</span>
        <span className={`metric-icon ${tone}`}>
          <Icon size={18} />
        </span>
      </div>
      <strong>{value}</strong>
      <small>
        <TrendingUp size={13} /> {note}
      </small>
    </div>
  );
}

export default function EncomendaApp() {
  const [page, setPage] = useState<Page>("Dashboard");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [orderItems, setOrderItems] = useState<OrderItemRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [productionTasks, setProductionTasks] = useState<ProductionTaskRecord[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryRecord[]>([]);
  const [dbCustomers, setDbCustomers] = useState<CustomerRecord[]>([]);
  const [dbProducts, setDbProducts] = useState<ProductWithInventory[]>([]);
  const [inventoryAlerts, setInventoryAlerts] = useState<InventoryAlertView[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [monthlySummaries, setMonthlySummaries] = useState<MonthlyFinancialSummaryView[]>([]);
  const [orderSummaries, setOrderSummaries] = useState<OrderFinancialSummaryView[]>([]);
  const [members, setMembers] = useState<EstablishmentMemberRecord[]>([]);

  const [search, setSearch] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<"Todos" | OrderStatus>("Todos");
  const [stockLevelFilter, setStockLevelFilter] = useState<"Todos" | "alertas" | StockLevel>("Todos");
  const [productActiveFilter, setProductActiveFilter] = useState<"all" | "active" | "inactive">("all");
  const [deliveryFilter, setDeliveryFilter] = useState<"Pendentes" | "Todas" | DeliveryStatus>("Pendentes");
  const [dashboardSalesRange, setDashboardSalesRange] = useState<DashboardSalesRange>("week");
  const [reportPeriod, setReportPeriod] = useState<ReportPeriodKey>("30d");
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState("Todas");

  const [toast, setToast] = useState("");
  const [shopName, setShopName] = useState(DEFAULT_SETTINGS.shopName);
  const [whatsapp, setWhatsapp] = useState(DEFAULT_SETTINGS.whatsapp);
  const [email, setEmail] = useState(DEFAULT_SETTINGS.email);
  const [seasonalDecorEnabled, setSeasonalDecorEnabled] = useState(SHOW_SEASONAL_DECOR);

  const [newOrderOpen, setNewOrderOpen] = useState(false);
  const [newOrderCustomerId, setNewOrderCustomerId] = useState("");
  const [newCustomer, setNewCustomer] = useState("");
  const [newItem, setNewItem] = useState("");
  const [newDate, setNewDate] = useState(() => getLocalDateIso());
  const [newOrderTime, setNewOrderTime] = useState("10:00");
  const [newAmount, setNewAmount] = useState("");
  const [newOrderAddress, setNewOrderAddress] = useState("");
  const [newOrderNotes, setNewOrderNotes] = useState("");
  const [newOrderItems, setNewOrderItems] = useState<{ product_id: string; quantity: number; notes?: string }[]>([]);
  const [newOrderPickerProductId, setNewOrderPickerProductId] = useState("");
  const [newOrderPickerQty, setNewOrderPickerQty] = useState("1");
  const [newOrderPickerNotes, setNewOrderPickerNotes] = useState("");
  const [newOrderBusy, setNewOrderBusy] = useState(false);

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [deliveryModalOpen, setDeliveryModalOpen] = useState(false);
  const [editingDelivery, setEditingDelivery] = useState<DeliveryRecord | null>(null);
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductWithInventory | null>(null);
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerRecord | null>(null);
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<ExpenseRecord | null>(null);

  const [editingStockId, setEditingStockId] = useState<string | null>(null);
  const [editingStockQty, setEditingStockQty] = useState("");
  const [savingStockId, setSavingStockId] = useState<string | null>(null);

  const [newMemberUserId, setNewMemberUserId] = useState("");
  const [newMemberRole, setNewMemberRole] = useState<"manager" | "staff">("staff");
  const [confirmRemoveMemberId, setConfirmRemoveMemberId] = useState<string | null>(null);
  const [teamBusy, setTeamBusy] = useState(false);
  const [newShopName, setNewShopName] = useState("");
  const [creatingShopBusy, setCreatingShopBusy] = useState(false);
  const [switchingStoreBusy, setSwitchingStoreBusy] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const [authChecking, setAuthChecking] = useState(isSupabaseConfigured);
  const [sessionUser, setSessionUser] = useState<User | null>(null);
  const [establishments, setEstablishments] = useState<Establishment[]>([]);
  const [establishmentId, setEstablishmentId] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<EstablishmentRole | null>(null);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [workspaceError, setWorkspaceError] = useState("");

  const [authMode, setAuthMode] = useState<"login" | "signup" | "reset">("login");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authShopName, setAuthShopName] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authInfo, setAuthInfo] = useState("");

  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);
  const [newRecoveryPassword, setNewRecoveryPassword] = useState("");
  const [confirmRecoveryPassword, setConfirmRecoveryPassword] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryError, setRecoveryError] = useState("");

  const [stockMovementOpen, setStockMovementOpen] = useState(false);
  const [productionTaskModalOpen, setProductionTaskModalOpen] = useState(false);
  const [productionSyncBusy, setProductionSyncBusy] = useState(false);

  const loadedKeyRef = useRef<string | null>(null);

  const activeShopName = shopName.trim() || DEFAULT_SETTINGS.shopName;
  const brandInitials = useMemo(() => getBrandInitials(activeShopName), [activeShopName]);

  const fetchOperationalData = async (estId: string, role?: EstablishmentRole | null) => {
    const canSeeFinances = role === "owner" || role === "manager";
    const [
      ordersRes,
      itemsRes,
      paymentsRes,
      tasksRes,
      deliveriesRes,
      customersRes,
      productsRes,
      alertsRes,
      membersRes,
      orderFinRes,
      expensesRes,
      monthlyFinRes
    ] = await Promise.all([
      listSupabaseOrders(estId),
      listOrderItems(estId),
      listPayments(estId),
      listProductionTasks(estId),
      listDeliveries(estId),
      listCustomers(estId),
      listProductsWithInventory(estId, role),
      listInventoryAlerts(estId),
      listEstablishmentMembers(estId),
      canSeeFinances
        ? listOrderFinancialSummaries(estId)
        : Promise.resolve<ServiceResult<OrderFinancialSummaryView[]>>({ data: [] }),
      canSeeFinances
        ? listExpenses(estId)
        : Promise.resolve<ServiceResult<ExpenseRecord[]>>({ data: [] }),
      canSeeFinances
        ? listMonthlyFinancialSummaries(estId)
        : Promise.resolve<ServiceResult<MonthlyFinancialSummaryView[]>>({ data: [] })
    ]);

    if (
      ordersRes.schemaMissing ||
      itemsRes.schemaMissing ||
      paymentsRes.schemaMissing ||
      tasksRes.schemaMissing ||
      deliveriesRes.schemaMissing ||
      membersRes.schemaMissing
    ) {
      setSchemaMissing(true);
      return;
    }

    if (ordersRes.error) {
      setWorkspaceError(ordersRes.error);
      setOrders([]);
    } else {
      setOrders(ordersRes.data);
    }

    setOrderItems(itemsRes.error ? [] : itemsRes.data);
    setPayments(paymentsRes.error ? [] : paymentsRes.data);
    setProductionTasks(tasksRes.error ? [] : tasksRes.data);
    setDeliveries(deliveriesRes.error ? [] : deliveriesRes.data);
    setDbCustomers(customersRes.error ? [] : customersRes.data);
    setDbProducts(productsRes.error ? [] : productsRes.data);
    setInventoryAlerts(alertsRes.error ? [] : alertsRes.data);
    setMembers(membersRes.error ? [] : membersRes.data);
    setOrderSummaries(orderFinRes.error ? [] : orderFinRes.data);
    setExpenses(expensesRes.error ? [] : expensesRes.data);
    setMonthlySummaries(monthlyFinRes.error ? [] : monthlyFinRes.data);
  };

  const refreshWorkspaceData = async () => {
    if (!establishmentId) return;
    await fetchOperationalData(establishmentId, userRole);
  };

  const loadEstablishmentData = async (est: Establishment, userIdOverride?: string) => {
    setEstablishmentId(est.id);
    setSchemaMissing(false);
    setWorkspaceError("");
    setSelectedOrderId(null);

    const [roleRes, settingsRes] = await Promise.all([
      getEstablishmentRole(est.id),
      getEstablishmentSettings(est.id)
    ]);

    if (roleRes.schemaMissing || settingsRes.schemaMissing) {
      setSchemaMissing(true);
      return;
    }

    const activeUserId = userIdOverride ?? sessionUser?.id;
    if (!roleRes.data) {
      if (activeUserId) {
        clearSavedEstablishmentId(activeUserId);
      }
      setUserRole(null);
      setWorkspaceError("Você não possui acesso ativo a este estabelecimento.");
      return;
    }

    if (activeUserId) {
      saveActiveEstablishmentId(activeUserId, est.id);
    }

    setUserRole(roleRes.data);

    if (settingsRes.data) {
      setShopName(settingsRes.data.shop_name);
      setWhatsapp(settingsRes.data.whatsapp ?? "");
      setEmail(settingsRes.data.email ?? "");
      setSeasonalDecorEnabled(settingsRes.data.seasonal_decor_enabled);
    } else {
      setShopName(est.name);
      setWhatsapp("");
      setEmail("");
      setSeasonalDecorEnabled(true);
    }

    await fetchOperationalData(est.id, roleRes.data);
  };

  const loadSupabaseWorkspace = async (user: User, preferredEstablishmentId?: string) => {
    setSyncBusy(true);
    setWorkspaceError("");
    try {
      const metadataShopName =
        typeof user.user_metadata?.shop_name === "string" && user.user_metadata.shop_name.trim()
          ? user.user_metadata.shop_name.trim()
          : DEFAULT_SETTINGS.shopName;

      const listRes = await listUserEstablishments();
      if (listRes.schemaMissing) {
        setSchemaMissing(true);
        setEstablishmentId(null);
        setEstablishments([]);
        setUserRole(null);
        return;
      }
      if (listRes.error) {
        setWorkspaceError(listRes.error);
        setEstablishmentId(null);
        return;
      }

      let userStores = listRes.data;
      if (userStores.length === 0) {
        const createdRes = await ensureUserEstablishment(user.id, metadataShopName);
        if (createdRes.schemaMissing) {
          setSchemaMissing(true);
          setEstablishmentId(null);
          return;
        }
        if (createdRes.error || !createdRes.data) {
          setWorkspaceError(createdRes.error ?? "Não foi possível carregar o estabelecimento.");
          setEstablishmentId(null);
          return;
        }
        userStores = [createdRes.data];
      }

      setEstablishments(userStores);

      const candidateId = preferredEstablishmentId ?? readSavedEstablishmentId(user.id);
      const validSavedStore = candidateId ? userStores.find(e => e.id === candidateId) : undefined;
      if (candidateId && !validSavedStore) {
        clearSavedEstablishmentId(user.id);
      }

      const target = validSavedStore ?? userStores[0];
      await loadEstablishmentData(target, user.id);
    } finally {
      setSyncBusy(false);
    }
  };

  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) {
      setAuthChecking(false);
      return;
    }

    if (typeof window !== "undefined") {
      const callbackInfo = parseAuthCallbackFromUrl(window.location.search, window.location.hash);
      if (callbackInfo.errorMessage) {
        setAuthError(callbackInfo.errorMessage);
        setAuthMode("login");
        window.history.replaceState({}, document.title, window.location.pathname);
      }
      if (callbackInfo.isRecovery) {
        setPasswordRecoveryMode(true);
      }
    }

    let active = true;
    client.auth.getSession().then(({ data }) => {
      if (!active) return;
      const user = data.session?.user ?? null;
      setSessionUser(user);
      setAuthChecking(false);
      if (user && loadedKeyRef.current !== user.id) {
        loadedKeyRef.current = user.id;
        void loadSupabaseWorkspace(user);
      }
    });

    const { data: subscription } = client.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      const user = session?.user ?? null;
      setSessionUser(user);
      setAuthChecking(false);

      if (event === "PASSWORD_RECOVERY") {
        setPasswordRecoveryMode(true);
        setRecoveryError("");
        if (typeof window !== "undefined" && (window.location.hash || window.location.search)) {
          window.history.replaceState({}, document.title, window.location.pathname);
        }
      }

      if (user) {
        if (loadedKeyRef.current !== user.id) {
          loadedKeyRef.current = user.id;
          void loadSupabaseWorkspace(user);
        }
      } else {
        loadedKeyRef.current = null;
        setPasswordRecoveryMode(false);
        setNewRecoveryPassword("");
        setConfirmRecoveryPassword("");
        setRecoveryError("");
        setEstablishmentId(null);
        setEstablishments([]);
        setUserRole(null);
        setSchemaMissing(false);
        setWorkspaceError("");
        setOrders([]);
        setOrderItems([]);
        setPayments([]);
        setProductionTasks([]);
        setDeliveries([]);
        setDbCustomers([]);
        setDbProducts([]);
        setInventoryAlerts([]);
        setExpenses([]);
        setMonthlySummaries([]);
        setOrderSummaries([]);
        setMembers([]);
        setSelectedOrderId(null);
        setDeliveryModalOpen(false);
        setEditingDelivery(null);
        setProductModalOpen(false);
        setEditingProduct(null);
        setCustomerModalOpen(false);
        setEditingCustomer(null);
        setExpenseModalOpen(false);
        setEditingExpense(null);
        setShopName(DEFAULT_SETTINGS.shopName);
        setWhatsapp("");
        setEmail("");
        setSeasonalDecorEnabled(SHOW_SEASONAL_DECOR);
        setProfileMenuOpen(false);
        setConfirmRemoveMemberId(null);
      }
    });

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    document.title = `${activeShopName} — Gestão para confeitarias`;
  }, [activeShopName]);

  const filteredOrders = useMemo(
    () =>
      orders.filter(
        o =>
          `${o.code} ${o.customer_name} ${o.item_summary}`.toLowerCase().includes(search.toLowerCase()) &&
          (!dateFilter || o.delivery_date === dateFilter) &&
          (statusFilter === "Todos" || o.status === statusFilter)
      ),
    [orders, search, dateFilter, statusFilter]
  );

  const notify = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  };


  const navigateToPage = (
    nextPage: Page,
    opts?: { stockFilter?: "Todos" | "alertas" | StockLevel }
  ) => {
    setPage(nextPage);
    setMobileOpen(false);
    setProfileMenuOpen(false);
    setSearch("");
    setDateFilter("");
    setStatusFilter("Todos");
    setStockLevelFilter(opts?.stockFilter ?? "Todos");
    setProductActiveFilter("all");
    setDeliveryFilter("Pendentes");
    setExpenseCategoryFilter("Todas");
    setConfirmRemoveMemberId(null);
    setEditingStockId(null);
  };

  const handleSwitchEstablishment = async (chosen: Establishment) => {
    if (chosen.id === establishmentId || switchingStoreBusy) return;
    setSwitchingStoreBusy(true);
    try {
      setSelectedOrderId(null);
      setNewOrderOpen(false);
      setDeliveryModalOpen(false);
      setEditingDelivery(null);
      setProductModalOpen(false);
      setEditingProduct(null);
      setCustomerModalOpen(false);
      setEditingCustomer(null);
      setExpenseModalOpen(false);
      setEditingExpense(null);
      setProfileMenuOpen(false);
      setConfirmRemoveMemberId(null);
      setEditingStockId(null);
      setSearch("");
      setDateFilter("");
      setStatusFilter("Todos");
      setStockLevelFilter("Todos");
      setProductActiveFilter("all");
      setDeliveryFilter("Pendentes");
      setExpenseCategoryFilter("Todas");

      await loadEstablishmentData(chosen);
      notify(`Estabelecimento ativo: ${chosen.name}.`);
    } finally {
      setSwitchingStoreBusy(false);
    }
  };

  const advanceOrderStatus = async (order: OrderRecord) => {
    if (order.status === "Entregue") return;
    const next: OrderStatus =
      order.status === "Confirmado"
        ? "Em produção"
        : order.status === "Em produção"
        ? "Pronto"
        : "Entregue";

    if (!establishmentId || schemaMissing) return;

    const res = await updateSupabaseOrderStatus(establishmentId, order.id, next);
    if (res.error) {
      notify(`Erro ao atualizar no Supabase: ${res.error}`);
      return;
    }

    await refreshWorkspaceData();
    notify(`Pedido ${order.code} atualizado: ${next}.`);
  };

  const moveProductionCard = async (
    order: OrderRecord,
    targetStage: ProductionStage,
    task?: ProductionTaskRecord
  ) => {
    const currentStage: ProductionStage = task?.stage ?? orderStatusToProductionStage(order.status);
    if (currentStage === targetStage) return;

    if (!establishmentId || schemaMissing) return;

    if (task) {
      const res = await updateProductionStage(establishmentId, task.id, targetStage);
      if (res.error) {
        notify(`Erro ao atualizar produção: ${res.error}`);
        return;
      }
    } else {
      const nextStatus: OrderStatus = productionStageToOrderStatus(targetStage);
      const upsertRes = await upsertProductionTaskForOrder(establishmentId, {
        ...order,
        status: nextStatus
      });
      if (upsertRes.error) {
        notify(`Erro ao registrar tarefa de produção: ${upsertRes.error}`);
        return;
      }
      const statusRes = await updateSupabaseOrderStatus(establishmentId, order.id, nextStatus);
      if (statusRes.error) {
        notify(`Erro ao sincronizar status do pedido: ${statusRes.error}`);
        return;
      }
    }

    await refreshWorkspaceData();
    notify(`Pedido ${order.code} movido para: ${targetStage}.`);
  };

  const syncPendingProductionTasks = async () => {
    const existingOrderIds = new Set(productionTasks.map(t => t.order_id));
    const missingOrders = orders.filter(o => !existingOrderIds.has(o.id));
    if (missingOrders.length === 0) {
      notify("Todos os pedidos já possuem tarefa na produção.");
      return;
    }

    if (!establishmentId || schemaMissing) return;
    setProductionSyncBusy(true);
    try {
      const results = await Promise.all(
        missingOrders.map(ord => upsertProductionTaskForOrder(establishmentId, ord))
      );
      const firstErr = results.find(r => r.error)?.error;
      if (firstErr) {
        notify(`Erro ao sincronizar produção: ${firstErr}`);
        return;
      }
      await refreshWorkspaceData();
      notify(`${missingOrders.length} tarefa(s) sincronizada(s) na produção.`);
    } finally {
      setProductionSyncBusy(false);
    }
  };

  const advanceDeliveryRow = async (delivery: DeliveryRecord) => {
    if (delivery.status === "Entregue" || delivery.status === "Cancelada") return;
    const nextStatus: DeliveryStatus = delivery.status === "Agendada" ? "Em rota" : "Entregue";

    if (!establishmentId || schemaMissing) return;

    const res = await updateDelivery(establishmentId, delivery.id, { status: nextStatus });
    if (res.error) {
      notify(`Erro ao atualizar entrega: ${res.error}`);
      return;
    }

    await refreshWorkspaceData();
    notify(`Entrega atualizada: ${nextStatus}.`);
  };

  const reopenDeliveryRow = async (delivery: DeliveryRecord) => {
    if (delivery.status !== "Entregue" && delivery.status !== "Cancelada") return;

    if (!establishmentId || schemaMissing) return;

    const res = await updateDelivery(establishmentId, delivery.id, { status: "Agendada" });
    if (res.error) {
      notify(`Erro ao reabrir entrega: ${res.error}`);
      return;
    }

    await refreshWorkspaceData();
    notify("Entrega reaberta como Agendada.");
  };

  const exportCSV = () => {
    const rows = [
      ["Código", "Cliente", "Produto", "Data", "Horário", "Valor", "Status", "Pagamento", "Pago", "Pendente"],
      ...filteredOrders.map(o => [
        o.code,
        o.customer_name,
        o.item_summary,
        o.delivery_date,
        o.delivery_time.slice(0, 5),
        String(o.amount),
        o.status,
        o.payment_status,
        String(o.paid_amount),
        String(o.pending_amount)
      ])
    ];
    const csv = rows.map(r => r.map(v => `"${String(v).replaceAll('"', '""')}"`).join(";")).join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "pedidos-encomenda-facil.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeCatalogProducts = useMemo(
    () => dbProducts.filter(p => p.product.active),
    [dbProducts]
  );

  const newOrderComputedItemsTotal = useMemo(
    () =>
      newOrderItems.reduce((sum, entry) => {
        const found = dbProducts.find(p => p.product.id === entry.product_id);
        return sum + (found ? Number(found.product.sale_price) * entry.quantity : 0);
      }, 0),
    [newOrderItems, dbProducts]
  );

  const resetNewOrderForm = () => {
    setNewOrderCustomerId("");
    setNewCustomer("");
    setNewItem("");
    setNewDate(getLocalDateIso());
    setNewOrderTime("10:00");
    setNewAmount("");
    setNewOrderAddress("");
    setNewOrderNotes("");
    setNewOrderItems([]);
    setNewOrderPickerProductId(activeCatalogProducts[0]?.product.id ?? "");
    setNewOrderPickerQty("1");
    setNewOrderPickerNotes("");
  };

  const openNewOrderModal = () => {
    setMobileOpen(false);
    setProfileMenuOpen(false);
    resetNewOrderForm();
    setNewOrderOpen(true);
  };

  const closeNewOrderModal = () => {
    setNewOrderOpen(false);
    resetNewOrderForm();
  };

  const addDraftOrderItem = () => {
    const targetId = newOrderPickerProductId || activeCatalogProducts[0]?.product.id;
    if (!targetId) return;
    const qty = Number(newOrderPickerQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      notify("Informe uma quantidade válida.");
      return;
    }
    const itemNotes = newOrderPickerNotes.trim() || undefined;

    setNewOrderItems(prev => {
      const existing = prev.find(i => i.product_id === targetId);
      if (existing) {
        return prev.map(i =>
          i.product_id === targetId
            ? {
                ...i,
                quantity: Number((i.quantity + qty).toFixed(3)),
                notes: itemNotes ?? i.notes
              }
            : i
        );
      }
      return [...prev, { product_id: targetId, quantity: Number(qty.toFixed(3)), notes: itemNotes }];
    });
    setNewOrderPickerQty("1");
    setNewOrderPickerNotes("");
  };

  const addOrder = async (event?: FormEvent) => {
    event?.preventDefault();
    const autoSummary = newOrderItems
      .map(entry => {
        const found = dbProducts.find(p => p.product.id === entry.product_id)?.product;
        return found ? `${entry.quantity}x ${found.name}` : null;
      })
      .filter(Boolean)
      .join(", ");

    const effectiveSummary = newItem.trim() || autoSummary;

    if (!newCustomer.trim() || !effectiveSummary || !newDate) {
      notify("Preencha cliente, produto/resumo e data.");
      return;
    }

    const parsedAmount = Number(newAmount);
    if (newOrderItems.length === 0 && (!newAmount.trim() || !Number.isFinite(parsedAmount) || parsedAmount < 0)) {
      notify("Informe o valor total do pedido ou inclua itens do catálogo.");
      return;
    }

    const mappedItems: NewOrderItemInput[] = newOrderItems.map(entry => {
      const prod = dbProducts.find(p => p.product.id === entry.product_id)?.product;
      return {
        product_id: entry.product_id,
        product_name: prod?.name,
        quantity: entry.quantity,
        unit_price: prod?.sale_price,
        unit_cost: prod?.cost_price,
        notes: entry.notes ?? null
      };
    });

    const amountVal = mappedItems.length > 0 ? newOrderComputedItemsTotal : Math.max(0, parsedAmount);

    if (!establishmentId || schemaMissing) {
      notify("Conecte sua conta e selecione um estabelecimento válido.");
      return;
    }

    setNewOrderBusy(true);
    try {
      const res = await createSupabaseOrder(
        establishmentId,
        {
          customer_id: newOrderCustomerId || null,
          customer_name: newCustomer.trim(),
          item_summary: effectiveSummary,
          delivery_date: newDate,
          delivery_time: newOrderTime || "10:00",
          amount: amountVal,
          address: newOrderAddress.trim() || null,
          notes: newOrderNotes.trim() || null,
          items: mappedItems
        },
        userRole
      );

      if (res.error || !res.data) {
        notify(`Erro ao salvar pedido: ${res.error ?? "falha inesperada"}`);
        return;
      }

      await refreshWorkspaceData();
      closeNewOrderModal();
      notify(`Pedido ${res.data.code} salvo no Supabase com sucesso.`);
    } finally {
      setNewOrderBusy(false);
    }
  };

  const saveSettings = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!establishmentId || schemaMissing) {
      notify("Conecte sua conta para salvar as configurações no banco.");
      return;
    }
    if (userRole === "staff") {
      notify("Apenas proprietários e gerentes podem alterar as configurações da loja.");
      return;
    }

    if (!isValidPhoneFormat(whatsapp)) {
      notify("Informe um WhatsApp válido com DDD (entre 8 e 15 dígitos) ou deixe em branco.");
      return;
    }
    if (!isValidEmailFormat(email)) {
      notify("Informe um e-mail de contato válido ou deixe o campo em branco.");
      return;
    }

    const normalizedName = shopName.trim() || DEFAULT_SETTINGS.shopName;
    setShopName(normalizedName);

    const res = await saveEstablishmentSettings(
      establishmentId,
      {
        shop_name: normalizedName,
        whatsapp: whatsapp.trim() || null,
        email: email.trim() || null,
        seasonal_decor_enabled: seasonalDecorEnabled
      },
      userRole
    );

    if (res.error) {
      notify(`Erro ao salvar configurações: ${res.error}`);
      return;
    }
    if (userRole === "owner") {
      setEstablishments(prev =>
        prev.map(est => (est.id === establishmentId ? { ...est, name: normalizedName } : est))
      );
    }
    notify(`Configurações salvas para "${normalizedName}".`);
  };

  const handleStepStockQuantity = async (item: ProductWithInventory, delta: number) => {
    if (!item.inventory) {
      notify("Este produto ainda não possui registro de estoque.");
      return;
    }
    const nextQty = Math.max(0, Number((Number(item.inventory.quantity) + delta).toFixed(3)));
    if (!establishmentId) return;
    const res = await updateInventoryQuantity(establishmentId, item.inventory.id, nextQty);
    if (res.error) {
      notify(`Erro ao ajustar estoque: ${res.error}`);
      return;
    }
    await refreshWorkspaceData();
    notify(`Estoque de ${item.product.name} atualizado para ${nextQty} ${item.product.unit}.`);
  };

  const handleSaveInlineStock = async (item: ProductWithInventory) => {
    if (!item.inventory) return;
    const parsed = Number(editingStockQty.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed < 0) {
      notify("Informe uma quantidade válida (zero ou maior).");
      return;
    }
    const normalized = Number(parsed.toFixed(3));
    if (!establishmentId) return;
    setSavingStockId(item.product.id);
    try {
      const res = await updateInventoryQuantity(establishmentId, item.inventory.id, normalized);
      if (res.error) {
        notify(`Erro ao atualizar estoque: ${res.error}`);
        return;
      }
      setEditingStockId(null);
      await refreshWorkspaceData();
      notify(`Estoque de ${item.product.name} definido para ${normalized} ${item.product.unit}.`);
    } finally {
      setSavingStockId(null);
    }
  };

  const handleAddMember = async () => {
    if (!establishmentId || userRole !== "owner") return;
    if (!isValidUuid(newMemberUserId)) {
      notify("Informe um User ID (UUID) válido do usuário cadastrado no Supabase.");
      return;
    }
    if (newMemberUserId.trim() === sessionUser?.id) {
      notify("Você já faz parte deste estabelecimento como proprietário.");
      return;
    }

    setTeamBusy(true);
    try {
      const res = await addEstablishmentMember(establishmentId, newMemberUserId.trim(), newMemberRole);
      if (res.error) {
        notify(res.error);
        return;
      }
      setNewMemberUserId("");
      await refreshWorkspaceData();
      notify("Membro adicionado ao estabelecimento.");
    } finally {
      setTeamBusy(false);
    }
  };

  const handleUpdateMemberRole = async (member: EstablishmentMemberRecord, role: "manager" | "staff") => {
    if (!establishmentId || userRole !== "owner" || member.user_id === sessionUser?.id) return;
    setTeamBusy(true);
    try {
      const res = await updateEstablishmentMemberRole(establishmentId, member.id, role);
      if (res.error) {
        notify(res.error);
        return;
      }
      await refreshWorkspaceData();
      notify(`Permissão atualizada para ${ROLE_LABELS[role]}.`);
    } finally {
      setTeamBusy(false);
    }
  };

  const handleRemoveMember = async (member: EstablishmentMemberRecord) => {
    if (!establishmentId || userRole !== "owner" || member.user_id === sessionUser?.id) return;
    setTeamBusy(true);
    try {
      const res = await removeEstablishmentMember(establishmentId, member.id);
      if (res.error) {
        notify(res.error);
        return;
      }
      setConfirmRemoveMemberId(null);
      await refreshWorkspaceData();
      notify("Membro removido da equipe.");
    } finally {
      setTeamBusy(false);
    }
  };

  const handleCreateNewEstablishment = async () => {
    if (!sessionUser || userRole !== "owner") return;
    if (!newShopName.trim()) {
      notify("Informe o nome do novo estabelecimento.");
      return;
    }
    setCreatingShopBusy(true);
    try {
      const res = await createEstablishment(sessionUser.id, newShopName.trim());
      if (res.error || !res.data) {
        notify(res.error ?? "Não foi possível criar o estabelecimento.");
        return;
      }
      setNewShopName("");
      await loadSupabaseWorkspace(sessionUser, res.data.id);
      notify(`Estabelecimento "${res.data.name}" criado.`);
    } finally {
      setCreatingShopBusy(false);
    }
  };

  const copyCurrentUserId = async () => {
    if (!sessionUser?.id || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(sessionUser.id);
      notify("Seu User ID foi copiado.");
    } catch {
      notify("Não foi possível copiar automaticamente.");
    }
  };

  const handleAuthSubmit = async (event?: FormEvent) => {
    event?.preventDefault();
    setAuthError("");
    setAuthInfo("");

    if (!authEmail.trim()) {
      setAuthError("Informe um endereço de e-mail válido.");
      return;
    }

    if (authMode === "reset") {
      setAuthBusy(true);
      try {
        const res = await sendPasswordReset(authEmail);
        if (res.error) {
          setAuthError(res.error);
          return;
        }
        setAuthInfo("Enviamos um link de recuperação para o seu e-mail.");
      } finally {
        setAuthBusy(false);
      }
      return;
    }

    if (authPassword.length < 6) {
      setAuthError("A senha precisa ter pelo menos 6 caracteres.");
      return;
    }

    setAuthBusy(true);
    try {
      if (authMode === "login") {
        const res = await signInWithEmail(authEmail, authPassword);
        if (res.error) {
          setAuthError(res.error);
          return;
        }
        setAuthPassword("");
        notify("Login realizado com sucesso.");
      } else {
        const res = await signUpWithEmail(authEmail, authPassword, authShopName);
        if (res.error) {
          setAuthError(res.error);
          return;
        }
        setAuthPassword("");
        if (res.needsEmailConfirmation) {
          setAuthInfo("Conta criada! Confirme seu e-mail para entrar no sistema.");
          setAuthMode("login");
        } else {
          notify("Conta criada e conectada ao Supabase.");
        }
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    const res = await signOutUser();
    if (res.error) {
      notify(res.error);
      return;
    }
    setPasswordRecoveryMode(false);
    notify("Sessão encerrada com segurança.");
  };

  const handleUpdateRecoveryPassword = async (event?: FormEvent) => {
    event?.preventDefault();
    setRecoveryError("");

    if (newRecoveryPassword.length < 6) {
      setRecoveryError("A nova senha precisa ter pelo menos 6 caracteres.");
      return;
    }
    if (newRecoveryPassword !== confirmRecoveryPassword) {
      setRecoveryError("As senhas informadas não coincidem.");
      return;
    }

    setRecoveryBusy(true);
    try {
      const res = await updateUserPassword(newRecoveryPassword);
      if (res.error) {
        setRecoveryError(res.error);
        return;
      }
      setPasswordRecoveryMode(false);
      setNewRecoveryPassword("");
      setConfirmRecoveryPassword("");
      if (typeof window !== "undefined" && (window.location.hash || window.location.search)) {
        window.history.replaceState({}, document.title, window.location.pathname);
      }
      if (sessionUser && !establishmentId) {
        await loadSupabaseWorkspace(sessionUser);
      }
      notify("Senha atualizada com sucesso.");
    } finally {
      setRecoveryBusy(false);
    }
  };

  const actionButton = (label: string, onClick: () => void, icon = Plus) => {
    const Icon = icon;
    return (
      <button type="button" className="primary-btn" onClick={onClick}>
        <Icon size={16} />
        {label}
      </button>
    );
  };

  const renderBrandTitle = () => {
    if (activeShopName.toLowerCase() === "encomenda fácil") {
      return (
        <b>
          encomenda<span>fácil</span>
        </b>
      );
    }
    return <b>{activeShopName}</b>;
  };

  const renderDashboard = () => {
    const metrics = computeDashboardMetrics(
      orders,
      deliveries,
      dbProducts,
      inventoryAlerts,
      dashboardSalesRange
    );

    return (
      <>
        <SectionTitle
          title={getGreetingByHour()}
          subtitle="Aqui está o resumo do seu negócio hoje."
          action={actionButton("Novo pedido", openNewOrderModal)}
        />
        <div className="metrics-grid">
          <Metric
            label="Vendas do mês"
            value={money(metrics.monthSales)}
            note={metrics.monthSalesNote}
            icon={CircleDollarSign}
          />
          <Metric
            label="Pedidos recebidos"
            value={String(metrics.totalOrdersCount)}
            note={`${metrics.weekOrdersCount} nesta semana`}
            icon={ShoppingBag}
            tone="gold"
          />
          <Metric
            label="Em produção"
            value={String(metrics.inProductionCount)}
            note={`${metrics.dueTodayAttention} ${metrics.dueTodayAttention === 1 ? "precisa" : "precisam"} de atenção hoje`}
            icon={ChefHat}
            tone="sage"
          />
          <Metric
            label="Entregas próximas"
            value={String(metrics.upcomingDeliveriesCount)}
            note={metrics.nextDeliveryNote}
            icon={Truck}
            tone="rose"
          />
        </div>
        <div className="dashboard-grid">
          <div className="card chart-card">
            <div className="card-heading">
              <div>
                <h3>Visão geral de vendas</h3>
                <p>
                  {dashboardSalesRange === "week"
                    ? "Acompanhe o desempenho da semana atual"
                    : "Últimos 7 dias de entregas"}
                </p>
              </div>
              <button
                className="select-btn"
                onClick={() =>
                  setDashboardSalesRange(prev => (prev === "week" ? "last7" : "week"))
                }
              >
                {dashboardSalesRange === "week" ? "Esta semana" : "Últimos 7 dias"}{" "}
                <ChevronDown size={14} />
              </button>
            </div>
            <div className="chart-total">
              <strong>{money(metrics.chartTotal)}</strong>
              <span>
                <TrendingUp size={14} /> {metrics.chartTrendLabel}
              </span>
            </div>
            <div className="chart">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={metrics.salesPoints}>
                  <defs>
                    <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#B78355" stopOpacity={0.25} />
                      <stop offset="100%" stopColor="#B78355" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="#F0E8DF" vertical={false} />
                  <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: "#9B8B7D", fontSize: 12 }} />
                  <YAxis hide />
                  <Tooltip formatter={v => money(Number(v ?? 0))} />
                  <Area type="monotone" dataKey="value" stroke="#A9774E" strokeWidth={3} fill="url(#salesFill)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="card today-card">
            <div className="card-heading">
              <div>
                <h3>Resumo de hoje</h3>
                <p>{formatTodayCardDate()}</p>
              </div>
              <CalendarDays size={19} color="#A9774E" />
            </div>
            <div className="today-number">
              <strong>{String(metrics.todayTotal).padStart(2, "0")}</strong>
              <span>pedidos para hoje</span>
            </div>
            <div className="summary-line">
              <span>
                <i className="dot brown-dot" />
                Confirmados
              </span>
              <b>{metrics.todayConfirmed}</b>
            </div>
            <div className="summary-line">
              <span>
                <i className="dot gold-dot" />
                Em produção
              </span>
              <b>{metrics.todayProduction}</b>
            </div>
            <div className="summary-line">
              <span>
                <i className="dot green-dot" />
                Prontos
              </span>
              <b>{metrics.todayReady}</b>
            </div>
            <div className="soft-note">
              <Sparkles size={15} /> Seu negócio está no ritmo. Continue assim!
            </div>
          </div>
        </div>
        <div className="card table-card">
          <div className="card-heading">
            <div>
              <h3>Pedidos recentes</h3>
              <p>Os últimos pedidos recebidos</p>
            </div>
            <button className="text-btn" onClick={() => navigateToPage("Pedidos")}>
              Ver todos <ArrowUpRight size={15} />
            </button>
          </div>
          <OrdersTable
            orders={orders.slice(0, 4)}
            onSelectOrder={o => setSelectedOrderId(o.id)}
          />
        </div>
        <div className="bottom-grid">
          <div className="promo-card">
            <div className="promo-spark">✦</div>
            <div>
              <span>UM TOQUE ESPECIAL</span>
              <h3>
                Pequenos detalhes,
                <br />
                grandes momentos.
              </h3>
              <p>Organize sua rotina e tenha mais tempo para criar.</p>
            </div>
            <CakeSlice size={74} strokeWidth={1.1} />
          </div>
          <div className="card attention-card">
            <div className="card-heading">
              <div>
                <h3>Atenção ao estoque</h3>
                <p>Itens abaixo do mínimo ou acima do máximo</p>
              </div>
              <AlertTriangle size={18} color="#B78355" />
            </div>
            {metrics.stockAlerts.slice(0, 3).map(alert => (
              <div className="stock-alert" key={alert.id}>
                <span>
                  {alert.product_name} · <small>{alert.alert_label}</small>
                </span>
                <b>
                  {alert.quantity} {alert.unit}
                </b>
              </div>
            ))}
            {metrics.stockAlerts.length === 0 && (
              <div className="soft-note" style={{ marginTop: "6px", marginBottom: "10px" }}>
                <CheckCircle2 size={15} /> Todos os itens estão em nível adequado.
              </div>
            )}
            <button
              className="text-btn"
              onClick={() =>
                navigateToPage("Produtos e estoque", {
                  stockFilter: metrics.stockAlerts.length > 0 ? "alertas" : "Todos"
                })
              }
            >
              Ver estoque <ArrowUpRight size={14} />
            </button>
          </div>
        </div>
      </>
    );
  };

  const renderOrders = () => {
    const statusOptions: ("Todos" | OrderStatus)[] = [
      "Todos",
      "Confirmado",
      "Em produção",
      "Pronto",
      "Entregue"
    ];
    return (
      <>
        <SectionTitle
          title="Pedidos"
          subtitle="Acompanhe e organize todas as suas encomendas."
          action={actionButton("Novo pedido", openNewOrderModal)}
        />
        <div className="card filter-card">
          <div className="search-wrap">
            <Search size={16} />
            <input
              placeholder="Buscar por cliente, pedido ou produto..."
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          <div className="filter-actions">
            <label className="date-input" aria-label="Filtrar por data">
              <CalendarDays size={15} />
              <input type="date" value={dateFilter} onChange={e => setDateFilter(e.target.value)} />
            </label>
            <button className="outline-btn" onClick={exportCSV}>
              <Download size={15} /> Exportar
            </button>
          </div>
        </div>
        <div className="card table-card">
          <div className="card-heading">
            <div>
              <h3>Todos os pedidos</h3>
              <p>{filteredOrders.length} encomendas encontradas</p>
            </div>
            <button
              className="select-btn"
              onClick={() => {
                setSearch("");
                setDateFilter("");
                setStatusFilter("Todos");
              }}
            >
              <Filter size={14} /> Limpar filtros
            </button>
          </div>
          <div className="orders-status-bar" role="group" aria-label="Filtrar por status">
            {statusOptions.map(status => {
              const count =
                status === "Todos" ? orders.length : orders.filter(o => o.status === status).length;
              return (
                <button
                  key={status}
                  type="button"
                  className={`status-chip ${statusFilter === status ? "active" : ""}`}
                  onClick={() => setStatusFilter(status)}
                >
                  <span>{status}</span>
                  <span className="status-chip-count">{count}</span>
                </button>
              );
            })}
          </div>
          <OrdersTable
            orders={filteredOrders}
            showCustomerAvatar
            onAdvanceStatus={advanceOrderStatus}
            onSelectOrder={o => setSelectedOrderId(o.id)}
          />
        </div>
      </>
    );
  };

  const renderDeliveries = () => {
    const orderMap = new Map(orders.map(o => [o.id, o]));
    const now = new Date();
    const todayIso = getLocalDateIso(now);
    const plus7Iso = addDaysIso(now, 7);

    const activeDeliveries = deliveries
      .filter(d => d.status !== "Entregue" && d.status !== "Cancelada")
      .sort((a, b) =>
        `${a.scheduled_date} ${a.scheduled_time}`.localeCompare(`${b.scheduled_date} ${b.scheduled_time}`)
      );

    const visibleDeliveries = deliveries
      .filter(d => {
        if (deliveryFilter === "Pendentes") {
          return d.status !== "Entregue" && d.status !== "Cancelada";
        }
        if (deliveryFilter === "Todas") return true;
        return d.status === deliveryFilter;
      })
      .sort((a, b) =>
        `${a.scheduled_date} ${a.scheduled_time}`.localeCompare(`${b.scheduled_date} ${b.scheduled_time}`)
      );

    const deliveryFilterOptions: {
      key: "Pendentes" | "Todas" | DeliveryStatus;
      label: string;
      count: number;
    }[] = [
      { key: "Pendentes", label: "Pendentes", count: activeDeliveries.length },
      { key: "Agendada", label: "Agendadas", count: deliveries.filter(d => d.status === "Agendada").length },
      { key: "Em rota", label: "Em rota", count: deliveries.filter(d => d.status === "Em rota").length },
      { key: "Entregue", label: "Entregues", count: deliveries.filter(d => d.status === "Entregue").length },
      { key: "Cancelada", label: "Canceladas", count: deliveries.filter(d => d.status === "Cancelada").length },
      { key: "Todas", label: "Todas", count: deliveries.length }
    ];

    const todayCount = activeDeliveries.filter(d => d.scheduled_date === todayIso).length;
    const weekCount = activeDeliveries.filter(
      d => d.scheduled_date >= todayIso && d.scheduled_date <= plus7Iso
    ).length;
    const completedCount = deliveries.filter(d => d.status === "Entregue").length;

    return (
      <>
        <SectionTitle
          title="Entregas"
          subtitle="Visualize o que precisa sair da cozinha e quando."
          action={actionButton("Adicionar entrega", () => {
            setMobileOpen(false);
            setProfileMenuOpen(false);
            setEditingDelivery(null);
            setDeliveryModalOpen(true);
          })}
        />
        <div className="delivery-layout">
          <div className="card">
            <div className="card-heading">
              <div>
                <h3>Agenda de entregas</h3>
                <p>Organizada por data, horário e status</p>
              </div>
              <span className="delivery-header-icon">
                <CalendarCheck size={19} />
              </span>
            </div>
            <div className="orders-status-bar" role="group" aria-label="Filtrar entregas por status">
              {deliveryFilterOptions.map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  className={`status-chip ${deliveryFilter === opt.key ? "active" : ""}`}
                  onClick={() => setDeliveryFilter(opt.key)}
                >
                  <span>{opt.label}</span>
                  <span className="status-chip-count">{opt.count}</span>
                </button>
              ))}
            </div>
            {visibleDeliveries.map(d => {
              const linkedOrder = orderMap.get(d.order_id);
              const tileTone =
                d.status === "Entregue" || d.status === "Em rota" || linkedOrder?.status === "Pronto"
                  ? "tone-green"
                  : linkedOrder?.status === "Em produção"
                  ? "tone-amber"
                  : "";
              const canReopen = d.status === "Entregue" || d.status === "Cancelada";
              return (
                <div className="delivery-row" key={d.id}>
                  <div className={`date-tile ${tileTone}`}>
                    <b>{new Date(d.scheduled_date + "T12:00:00").getDate()}</b>
                    <small>
                      {new Date(d.scheduled_date + "T12:00:00").toLocaleDateString("pt-BR", {
                        month: "short"
                      })}
                    </small>
                  </div>
                  <div className="delivery-info">
                    <b>{linkedOrder?.customer_name ?? "Pedido vinculado"}</b>
                    <span>{linkedOrder?.item_summary ?? "Encomenda agendada"}</span>
                    {d.address && <span className="delivery-address-line">{d.address}</span>}
                    <small>
                      <span className="delivery-code">{linkedOrder?.code ?? "ENTREGA"}</span>
                      <span aria-hidden="true">·</span>
                      <Clock3 size={12} /> {d.scheduled_time.slice(0, 5)}
                    </small>
                  </div>
                  <div className="delivery-row-actions">
                    <Status value={d.status} />
                    {canReopen ? (
                      <button
                        type="button"
                        className="row-advance-btn"
                        onClick={() => void reopenDeliveryRow(d)}
                      >
                        Reabrir <ArrowUpRight size={12} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="row-advance-btn"
                        onClick={() => void advanceDeliveryRow(d)}
                      >
                        {d.status === "Agendada" ? "Iniciar rota" : "Entregar"}
                        <ArrowUpRight size={12} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Editar entrega"
                      onClick={() => {
                        setEditingDelivery(d);
                        setDeliveryModalOpen(true);
                      }}
                    >
                      <MoreHorizontal size={17} />
                    </button>
                  </div>
                </div>
              );
            })}
            {visibleDeliveries.length === 0 && (
              <div className="soft-note" style={{ marginTop: 0 }}>
                <Truck size={15} /> Nenhuma entrega encontrada para o filtro "{deliveryFilter}".
              </div>
            )}
          </div>
          <div className="card delivery-side">
            <div className="delivery-side-head">
              <h3>Resumo das entregas</h3>
              <span className="delivery-header-icon">
                <Truck size={18} />
              </span>
            </div>
            <div className="delivery-stats-stack">
              <div className="delivery-stat-card tone-rose">
                <span className="delivery-stat-label">
                  <Clock3 size={15} /> Hoje
                </span>
                <b>{todayCount}</b>
              </div>
              <div className="delivery-stat-card tone-gold">
                <span className="delivery-stat-label">
                  <CalendarDays size={15} /> Próximos 7 dias
                </span>
                <b>{weekCount}</b>
              </div>
              <div className="delivery-stat-card tone-sage">
                <span className="delivery-stat-label">
                  <CheckCircle2 size={15} /> Concluídas
                </span>
                <b>{completedCount}</b>
              </div>
            </div>
            <div className="delivery-note-strong">
              <Truck size={16} /> Confira endereço e horário antes de despachar.
            </div>
          </div>
        </div>
      </>
    );
  };

  const renderProduction = () => {
    const taskByOrderId = new Map(productionTasks.map(t => [t.order_id, t]));
    const itemsByOrderId = new Map<string, OrderItemRecord[]>();
    for (const item of orderItems) {
      const list = itemsByOrderId.get(item.order_id) ?? [];
      list.push(item);
      itemsByOrderId.set(item.order_id, list);
    }

    const ordersMissingTask = orders.filter(o => !taskByOrderId.has(o.id));

    const productionCards = orders.map(order => {
      const task = taskByOrderId.get(order.id);
      const stage: ProductionStage = task?.stage ?? orderStatusToProductionStage(order.status);
      return { order, task, stage, items: itemsByOrderId.get(order.id) ?? [] };
    });

    const stages: { name: ProductionStage; items: typeof productionCards }[] = [
      {
        name: "A preparar",
        items: productionCards.filter(c => c.stage === "A preparar")
      },
      {
        name: "Em produção",
        items: productionCards.filter(c => c.stage === "Em produção")
      },
      {
        name: "Prontos",
        items: productionCards.filter(c => c.stage === "Prontos")
      },
      {
        name: "Concluído",
        items: productionCards
          .filter(c => c.stage === "Concluído")
          .sort((a, b) => b.order.delivery_date.localeCompare(a.order.delivery_date))
      }
    ];

    return (
      <>
        <SectionTitle
          title="Produção"
          subtitle="Organize as etapas de preparo sem perder nenhum prazo."
          action={
            <div className="section-actions">
              <button
                type="button"
                className="outline-btn"
                onClick={() => {
                  setMobileOpen(false);
                  setProfileMenuOpen(false);
                  setProductionTaskModalOpen(true);
                }}
              >
                <ChefHat size={15} /> Adicionar à produção
              </button>
              {actionButton("Novo pedido", openNewOrderModal)}
            </div>
          }
        />
        <div className="production-intro">
          <ChefHat size={21} />
          <span>Fluxo de produção</span>
          <small>Atualize o status conforme cada encomenda avança ou retorna de etapa.</small>
        </div>
        {ordersMissingTask.length > 0 && (
          <div className="soft-note" style={{ marginTop: 0, marginBottom: "15px", justifyContent: "space-between", flexWrap: "wrap", gap: "10px" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
              <ChefHat size={15} /> Há {ordersMissingTask.length} pedido(s) ainda sem tarefa dedicada na fila de produção.
            </span>
            <button
              type="button"
              className="select-btn"
              disabled={productionSyncBusy}
              onClick={() => void syncPendingProductionTasks()}
            >
              {productionSyncBusy ? "Gerando..." : `Gerar tarefas dos pedidos (${ordersMissingTask.length})`}
            </button>
          </div>
        )}
        {orders.length === 0 ? (
          <div className="card" style={{ padding: "24px" }}>
            <div className="soft-note" style={{ marginTop: 0, justifyContent: "space-between", flexWrap: "wrap", gap: "12px" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                <ChefHat size={15} /> Nenhum pedido cadastrado para exibir na fila da cozinha. Crie uma encomenda ou adicione um pedido à produção.
              </span>
              <button type="button" className="primary-btn" onClick={openNewOrderModal}>
                <Plus size={15} /> Novo pedido
              </button>
            </div>
          </div>
        ) : (
          <div className="kanban">
            {stages.map((stage, i) => (
              <div className="kanban-col" key={stage.name}>
                <div className="kanban-head">
                  <b>{stage.name}</b>
                  <span>{stage.items.length}</span>
                </div>
                {stage.items.map(({ order, task, items }) => {
                  const prevStage: ProductionStage | null =
                    i === 1
                      ? "A preparar"
                      : i === 2
                      ? "Em produção"
                      : i === 3
                      ? "Prontos"
                      : null;
                  const nextStage: ProductionStage | null =
                    i === 0
                      ? "Em produção"
                      : i === 1
                      ? "Prontos"
                      : i === 2
                      ? "Concluído"
                      : null;
                  const cardNote = order.notes?.trim() || task?.notes?.trim() || "";

                  return (
                    <div className="production-card card" key={order.id}>
                      <div className="production-card-top">
                        <span>{order.code}</span>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Ver detalhes de ${order.code}`}
                          onClick={() => setSelectedOrderId(order.id)}
                        >
                          <MoreHorizontal size={17} />
                        </button>
                      </div>
                      <h3>{order.item_summary}</h3>
                      <p>{order.customer_name}</p>
                      {items.length > 0 && (
                        <ul className="production-items-list">
                          {items.map(it => (
                            <li key={it.id}>
                              <span>
                                <b>{it.quantity}×</b> {it.product_name}
                              </span>
                              {it.notes && <small>Obs.: {it.notes}</small>}
                            </li>
                          ))}
                        </ul>
                      )}
                      {cardNote && (
                        <div className="production-note">
                          <small>Obs.: {cardNote}</small>
                        </div>
                      )}
                      <div className="production-meta">
                        <span>
                          <CalendarDays size={13} />
                          {dateBR(task?.scheduled_date ?? order.delivery_date)}
                        </span>
                        <span>
                          <Clock3 size={13} />
                          {(task?.scheduled_time ?? order.delivery_time).slice(0, 5)}
                        </span>
                      </div>
                      <div className="production-actions">
                        {prevStage && (
                          <button
                            type="button"
                            className="outline-btn compact-btn"
                            onClick={() => void moveProductionCard(order, prevStage, task)}
                          >
                            Voltar
                          </button>
                        )}
                        {nextStage && (
                          <button
                            type="button"
                            className="advance-btn"
                            onClick={() => void moveProductionCard(order, nextStage, task)}
                          >
                            {i === 0 ? "Iniciar preparo" : i === 1 ? "Marcar como pronto" : "Concluir pedido"}{" "}
                            <ArrowUpRight size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {stage.items.length === 0 && (
                  <div className="soft-note" style={{ marginTop: 0 }}>
                    Sem encomendas nesta etapa.
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </>
    );
  };

  const canManageSettings = userRole === "owner" || userRole === "manager";

  const renderInventory = () => {
    const summary = computeInventorySummary(dbProducts);
    const filteredProducts = dbProducts.filter(item => {
      const matchesText = `${item.product.name} ${item.product.category}`
        .toLowerCase()
        .includes(search.toLowerCase());
      const level = item.inventory?.level ?? "ok";
      const matchesLevel =
        stockLevelFilter === "Todos"
          ? true
          : stockLevelFilter === "alertas"
          ? level !== "ok"
          : level === stockLevelFilter;
      const matchesActive =
        productActiveFilter === "all"
          ? true
          : productActiveFilter === "active"
          ? item.product.active
          : !item.product.active;
      return matchesText && matchesLevel && matchesActive;
    });

    const levelOptions: { key: "Todos" | "alertas" | StockLevel; label: string; count: number }[] = [
      { key: "Todos", label: "Todos", count: dbProducts.length },
      { key: "alertas", label: "Com alerta", count: summary.alertItems },
      {
        key: "critical",
        label: "Crítico",
        count: dbProducts.filter(p => p.inventory?.level === "critical").length
      },
      {
        key: "low",
        label: "Baixo",
        count: dbProducts.filter(p => p.inventory?.level === "low").length
      },
      {
        key: "overstock",
        label: "Acima do máx.",
        count: dbProducts.filter(p => p.inventory?.level === "overstock").length
      },
      {
        key: "ok",
        label: "Adequado",
        count: dbProducts.filter(p => (p.inventory?.level ?? "ok") === "ok").length
      }
    ];

    const activeOptions: { key: "all" | "active" | "inactive"; label: string; count: number }[] = [
      { key: "all", label: "Todos status", count: dbProducts.length },
      { key: "active", label: "Ativos", count: dbProducts.filter(p => p.product.active).length },
      { key: "inactive", label: "Inativos", count: dbProducts.filter(p => !p.product.active).length }
    ];

    return (
      <>
        <SectionTitle
          title="Produtos e estoque"
          subtitle="Controle seus produtos, insumos, limites e materiais."
          action={
            <div className="section-actions">
              <button
                type="button"
                className="outline-btn"
                onClick={() => {
                  setMobileOpen(false);
                  setProfileMenuOpen(false);
                  setStockMovementOpen(true);
                }}
              >
                <ArrowLeftRight size={15} /> Atualizar estoque
              </button>
              {canManageSettings &&
                actionButton("Adicionar produto", () => {
                  setMobileOpen(false);
                  setProfileMenuOpen(false);
                  setEditingProduct(null);
                  setProductModalOpen(true);
                })}
            </div>
          }
        />
        <div className="inventory-summary">
          <div className="card">
            <span>Itens cadastrados</span>
            <b>{summary.totalItems}</b>
          </div>
          <div className="card">
            <span>Alertas de estoque</span>
            <b className="warn-text">{summary.alertItems}</b>
          </div>
          {canManageSettings ? (
            <div className="card">
              <span>Valor em estoque</span>
              <b>{money(summary.stockValue)}</b>
            </div>
          ) : (
            <div className="card">
              <span>Itens ativos</span>
              <b>{dbProducts.filter(p => p.product.active).length}</b>
            </div>
          )}
        </div>
        <div className="card filter-card" style={{ marginBottom: "16px", alignItems: "flex-start" }}>
          <div className="search-wrap">
            <Search size={16} />
            <input
              placeholder="Buscar por produto ou categoria..."
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          <div className="stock-filter-stack">
            <div className="orders-status-bar" style={{ marginBottom: 0 }}>
              {levelOptions.map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  className={`status-chip ${stockLevelFilter === opt.key ? "active" : ""}`}
                  onClick={() => setStockLevelFilter(opt.key)}
                >
                  <span>{opt.label}</span>
                  <span className="status-chip-count">{opt.count}</span>
                </button>
              ))}
            </div>
            <div className="orders-status-bar" style={{ marginBottom: 0 }}>
              {activeOptions.map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  className={`status-chip ${productActiveFilter === opt.key ? "active" : ""}`}
                  onClick={() => setProductActiveFilter(opt.key)}
                >
                  <span>{opt.label}</span>
                  <span className="status-chip-count">{opt.count}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="inventory-grid">
          {filteredProducts.map(item => {
            const p = item.product;
            const inv = item.inventory;
            const qty = Number(inv?.quantity ?? 0);
            const minQty = Number(inv?.min_quantity ?? 0);
            const maxQty = inv?.max_quantity !== null && inv?.max_quantity !== undefined ? Number(inv.max_quantity) : null;
            const level: StockLevel = inv?.level ?? "ok";
            const refMax = maxQty ?? Math.max(minQty * 2.5, qty, 10);
            const barWidth = Math.max(8, Math.min(100, (qty / Math.max(refMax, 1)) * 100));
            const statusLabel =
              level === "critical"
                ? "Estoque crítico"
                : level === "low"
                ? "Estoque baixo"
                : level === "overstock"
                ? "Acima do máximo"
                : "Estoque adequado";
            const stepDelta = ["kg", "l", "lt"].includes(p.unit.toLowerCase()) ? 0.5 : 1;
            const isInlineEditing = editingStockId === p.id;

            return (
              <div className="card product-card" key={p.id}>
                <div className="product-top">
                  <span className="product-icon">
                    <Package size={20} />
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Editar ${p.name}`}
                    onClick={() => {
                      setMobileOpen(false);
                      setEditingProduct(item);
                      setProductModalOpen(true);
                    }}
                  >
                    <MoreHorizontal size={18} />
                  </button>
                </div>
                <small>
                  {p.category}
                  {!p.active ? " · Inativo" : ""}
                </small>
                <h3>{p.name}</h3>
                {isInlineEditing && inv ? (
                  <div className="stock-inline-edit">
                    <input
                      type="number"
                      min="0"
                      step="0.001"
                      value={editingStockQty}
                      onChange={e => setEditingStockQty(e.target.value)}
                      aria-label={`Nova quantidade de ${p.name}`}
                    />
                    <button
                      type="button"
                      className="stock-step-btn"
                      aria-label={`Confirmar quantidade de ${p.name}`}
                      disabled={savingStockId === p.id}
                      onClick={() => void handleSaveInlineStock(item)}
                    >
                      <Check size={13} />
                    </button>
                    <button
                      type="button"
                      className="stock-step-btn"
                      aria-label={`Cancelar edição de ${p.name}`}
                      onClick={() => setEditingStockId(null)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                ) : (
                  <div className="stock-quick-row">
                    <div className="stock-quantity">
                      <b>{qty}</b>
                      <span>{p.unit} disponíveis</span>
                    </div>
                    {inv && (
                      <div className="stock-step-group">
                        <button
                          type="button"
                          className="stock-step-btn"
                          aria-label={`Editar quantidade exata de ${p.name}`}
                          title="Informar quantidade exata"
                          onClick={() => {
                            setEditingStockId(p.id);
                            setEditingStockQty(String(qty));
                          }}
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          className="stock-step-btn"
                          aria-label={`Diminuir estoque de ${p.name}`}
                          disabled={qty <= 0}
                          onClick={() => void handleStepStockQuantity(item, -stepDelta)}
                        >
                          -
                        </button>
                        <button
                          type="button"
                          className="stock-step-btn"
                          aria-label={`Aumentar estoque de ${p.name}`}
                          onClick={() => void handleStepStockQuantity(item, stepDelta)}
                        >
                          +
                        </button>
                      </div>
                    )}
                  </div>
                )}
                <div className="stock-bar">
                  <i className={level} style={{ width: `${barWidth}%` }} />
                </div>
                <div className="product-footer">
                  <span>
                    <i className={`stock-level-dot ${level}`} aria-hidden="true" />
                    {statusLabel}
                    {maxQty !== null ? ` · máx ${maxQty}` : ""}
                  </span>
                  <b>
                    {canManageSettings ? (
                      <>
                        {money(Number(p.cost_price))} <small>/ custo</small>
                      </>
                    ) : (
                      <>
                        {money(Number(p.sale_price))} <small>/ venda</small>
                      </>
                    )}
                  </b>
                </div>
              </div>
            );
          })}
        </div>
        {filteredProducts.length === 0 && (
          <div className="card" style={{ padding: "24px", marginTop: "14px" }}>
            <div className="soft-note" style={{ marginTop: 0, justifyContent: "space-between", flexWrap: "wrap" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                <Package size={15} />{" "}
                {dbProducts.length === 0
                  ? "Nenhum produto ou insumo cadastrado ainda."
                  : "Nenhum produto encontrado para o filtro atual."}
              </span>
              {dbProducts.length === 0 && canManageSettings && (
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => {
                    setMobileOpen(false);
                    setEditingProduct(null);
                    setProductModalOpen(true);
                  }}
                >
                  <Plus size={15} /> Adicionar produto
                </button>
              )}
            </div>
          </div>
        )}
      </>
    );
  };

  const renderCustomers = () => {
    const filteredCustomers = dbCustomers.filter(c =>
      `${c.name} ${c.phone ?? ""} ${c.email ?? ""}`.toLowerCase().includes(search.toLowerCase())
    );

    return (
      <>
        <SectionTitle
          title="Clientes"
          subtitle="Seus clientes e o histórico automático de compras."
          action={actionButton("Adicionar cliente", () => {
            setMobileOpen(false);
            setProfileMenuOpen(false);
            setEditingCustomer(null);
            setCustomerModalOpen(true);
          })}
        />
        <div className="card filter-card">
          <div className="search-wrap">
            <Search size={17} />
            <input
              placeholder="Buscar cliente por nome, telefone ou e-mail..."
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          <span className="muted-label">{filteredCustomers.length} clientes cadastrados</span>
        </div>
        <div className="customers-grid">
          {filteredCustomers.map((c, idx) => (
            <div className="card customer-card" key={c.id}>
              <div className="customer-head">
                <div className={`avatar ${customerAvatarTones[idx % customerAvatarTones.length]}`}>
                  {c.initials}
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Editar cliente ${c.name}`}
                  onClick={() => {
                    setMobileOpen(false);
                    setEditingCustomer(c);
                    setCustomerModalOpen(true);
                  }}
                >
                  <MoreHorizontal size={18} />
                </button>
              </div>
              <h3>{c.name}</h3>
              <small>{c.since_label ?? "Cliente cadastrado"}</small>
              <div className="customer-stats">
                <div>
                  <b>{c.total_orders}</b>
                  <span>Pedidos</span>
                </div>
                <div>
                  <b>{money(Number(c.total_spent))}</b>
                  <span>Total comprado</span>
                </div>
              </div>
              <div className="customer-contact">
                <Phone size={14} />
                {c.phone || c.email || "Sem telefone ou e-mail"}
              </div>
            </div>
          ))}
        </div>
        {filteredCustomers.length === 0 && (
          <div className="card" style={{ padding: "24px", marginTop: "14px" }}>
            <div className="soft-note" style={{ marginTop: 0, justifyContent: "space-between", flexWrap: "wrap", gap: "12px" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                <Users size={15} />{" "}
                {dbCustomers.length === 0
                  ? "Nenhum cliente cadastrado ainda."
                  : "Nenhum cliente encontrado para a pesquisa."}
              </span>
              {dbCustomers.length === 0 && (
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => {
                    setMobileOpen(false);
                    setEditingCustomer(null);
                    setCustomerModalOpen(true);
                  }}
                >
                  <Plus size={15} /> Adicionar cliente
                </button>
              )}
            </div>
          </div>
        )}
      </>
    );
  };

  const renderReports = () => {
    const report = computeReportMetrics(
      orders,
      expenses,
      monthlySummaries,
      orderSummaries,
      reportPeriod
    );
    const expenseCategories = [
      "Todas",
      ...Array.from(new Set(expenses.map(e => e.category))).sort((a, b) => a.localeCompare(b))
    ];
    const visibleExpenses = report.filteredExpenses.filter(
      e => expenseCategoryFilter === "Todas" || e.category === expenseCategoryFilter
    );

    const periodOrder: ReportPeriodKey[] = ["7d", "30d", "month", "all"];
    const nextPeriod = periodOrder[(periodOrder.indexOf(reportPeriod) + 1) % periodOrder.length];
    const openOrdersCount = Math.max(0, report.filteredOrders.length - report.completedCount);

    return (
      <>
        <SectionTitle
          title="Relatórios"
          subtitle={
            canManageSettings
              ? "Entenda os resultados, custos, despesas e lucro real do negócio."
              : "Acompanhe o volume operacional de encomendas por período."
          }
          action={
            <button
              type="button"
              className="outline-btn"
              onClick={() => setReportPeriod(nextPeriod)}
            >
              <CalendarDays size={15} /> {REPORT_PERIOD_LABELS[reportPeriod]} <ChevronDown size={14} />
            </button>
          }
        />
        {canManageSettings ? (
          <div className="metrics-grid three">
            <Metric
              label="Faturamento"
              value={money(report.revenue)}
              note={`Recebido: ${money(report.received)}`}
              icon={CircleDollarSign}
            />
            <Metric
              label="Pedidos concluídos"
              value={String(report.completedCount)}
              note={`de ${report.filteredOrders.length} pedidos no período`}
              icon={PackageCheck}
              tone="sage"
            />
            <Metric
              label="Ticket médio"
              value={money(report.averageTicket)}
              note={`Pendente a receber: ${money(report.pending)}`}
              icon={TrendingUp}
              tone="gold"
            />
          </div>
        ) : (
          <div className="metrics-grid three">
            <Metric
              label="Pedidos no período"
              value={String(report.filteredOrders.length)}
              note={REPORT_PERIOD_LABELS[reportPeriod]}
              icon={ShoppingBag}
            />
            <Metric
              label="Pedidos concluídos"
              value={String(report.completedCount)}
              note={`de ${report.filteredOrders.length} encomendas`}
              icon={PackageCheck}
              tone="sage"
            />
            <Metric
              label="Em preparo / abertos"
              value={String(openOrdersCount)}
              note="Confirmados, em produção ou prontos"
              icon={ChefHat}
              tone="gold"
            />
          </div>
        )}
        <div className="reports-grid">
          <div className="card chart-card">
            <div className="card-heading">
              <div>
                <h3>{canManageSettings ? "Faturamento por dia" : "Pedidos por dia"}</h3>
                <p>
                  {canManageSettings
                    ? `Valor das encomendas · ${REPORT_PERIOD_LABELS[reportPeriod]}`
                    : `Volume de encomendas · ${REPORT_PERIOD_LABELS[reportPeriod]}`}
                </p>
              </div>
            </div>
            <div className="chart tall">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={canManageSettings ? report.dailyRevenue : report.dailyOrders}>
                  <CartesianGrid stroke="#F0E8DF" vertical={false} />
                  <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: "#9B8B7D", fontSize: 12 }} />
                  <YAxis hide />
                  <Tooltip
                    formatter={v =>
                      canManageSettings
                        ? money(Number(v ?? 0))
                        : `${Number(v ?? 0)} pedido(s)`
                    }
                  />
                  <Bar dataKey="value" fill="#A9774E" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="card chart-card">
            <div className="card-heading">
              <div>
                <h3>Pedidos por status</h3>
                <p>Distribuição no período selecionado</p>
              </div>
            </div>
            <div className="chart pie-chart">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={report.statusBreakdown}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={55}
                    outerRadius={85}
                    paddingAngle={4}
                  >
                    {["#A9774E", "#D7B17D", "#789477", "#C9BBAE"].map((c, i) => (
                      <Cell key={i} fill={c} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="legend">
              {report.statusBreakdown.map(item => (
                <span key={item.name}>
                  ● {item.name} ({item.value})
                </span>
              ))}
            </div>
          </div>
        </div>

        {canManageSettings ? (
          <div className="reports-finance-grid">
            <div className="card">
              <div className="card-heading">
                <div>
                  <h3>Despesas operacionais</h3>
                  <p>Lançamentos registrados no período ({visibleExpenses.length})</p>
                </div>
                <button
                  className="primary-btn"
                  onClick={() => {
                    setEditingExpense(null);
                    setExpenseModalOpen(true);
                  }}
                >
                  <Plus size={15} /> Nova despesa
                </button>
              </div>

              {expenseCategories.length > 1 && (
                <div className="orders-status-bar" style={{ marginBottom: "12px" }}>
                  {expenseCategories.map(cat => (
                    <button
                      key={cat}
                      className={`status-chip ${expenseCategoryFilter === cat ? "active" : ""}`}
                      onClick={() => setExpenseCategoryFilter(cat)}
                    >
                      <span>{cat}</span>
                    </button>
                  ))}
                </div>
              )}

              {visibleExpenses.length > 0 ? (
                <div className="sublist" style={{ marginBottom: 0 }}>
                  {visibleExpenses.map(exp => (
                    <div className="sublist-row" key={exp.id}>
                      <div className="sublist-main">
                        <b>
                          {exp.description} · {money(Number(exp.amount))}
                        </b>
                        <small>
                          {exp.category} · {dateBR(exp.expense_date)}
                          {exp.payment_method ? ` · ${exp.payment_method}` : ""}
                        </small>
                      </div>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Editar despesa ${exp.description}`}
                        onClick={() => {
                          setEditingExpense(exp);
                          setExpenseModalOpen(true);
                        }}
                      >
                        <MoreHorizontal size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="soft-note" style={{ marginTop: 0 }}>
                  <CircleDollarSign size={15} /> Nenhuma despesa registrada neste período.
                </div>
              )}
            </div>

            <div className="card">
              <div className="card-heading">
                <div>
                  <h3>Resultado financeiro</h3>
                  <p>Lucro líquido considerando custos e despesas</p>
                </div>
              </div>
              <div className="finance-kpis">
                <div className="finance-kpi-tile">
                  <span>Custo dos produtos</span>
                  <b>{money(report.productCost)}</b>
                </div>
                <div className="finance-kpi-tile">
                  <span>Despesas</span>
                  <b>{money(report.expensesTotal)}</b>
                </div>
                <div className="finance-kpi-tile">
                  <span>Recebido</span>
                  <b>{money(report.received)}</b>
                </div>
                <div className="finance-kpi-tile highlight">
                  <span>Lucro líquido</span>
                  <b>{money(report.netProfit)}</b>
                </div>
              </div>
              {report.currentMonthSummary && (
                <div className="soft-note" style={{ marginTop: 0, marginBottom: "14px" }}>
                  <ChartNoAxesCombined size={15} /> Resumo mensal consolidado:{" "}
                  <b>{money(Number(report.currentMonthSummary.net_profit))}</b> de lucro líquido no mês atual.
                </div>
              )}
              {report.filteredOrderSummaries.length > 0 && (
                <div className="sublist" style={{ marginBottom: 0 }}>
                  {report.filteredOrderSummaries.slice(0, 4).map(row => (
                    <div className="sublist-row" key={row.order_id}>
                      <div className="sublist-main">
                        <b>
                          {row.code} · {row.customer_name}
                        </b>
                        <small>
                          Total {money(Number(row.total_amount))} · Custo {money(Number(row.total_cost))} · Bruto{" "}
                          <b>{money(Number(row.gross_profit))}</b>
                        </small>
                      </div>
                      <Status value={row.payment_status} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="card" style={{ padding: "20px", marginTop: "15px" }}>
            <div className="soft-note" style={{ marginTop: 0 }}>
              <Lock size={15} /> Despesas e demonstrativo de lucro líquido ficam disponíveis apenas para proprietários e gerentes.
            </div>
          </div>
        )}
      </>
    );
  };

  const renderSettings = () => {
    const activeEstablishment = establishments.find(item => item.id === establishmentId);
    const selfDisplayName =
      typeof sessionUser?.user_metadata?.full_name === "string" &&
      sessionUser.user_metadata.full_name.trim()
        ? sessionUser.user_metadata.full_name.trim()
        : sessionUser?.email ?? activeShopName;

    return (
      <>
        <SectionTitle title="Configurações" subtitle="Gerencie as informações, lojas e permissões da sua equipe." />
        <div className="settings-layout">
          <div className="card settings-card">
            <div className="settings-heading">
              <span className="settings-icon">
                <Store size={19} />
              </span>
              <div>
                <h3>Dados do estabelecimento</h3>
                <p>Personalize o nome exibido em todo o sistema.</p>
              </div>
            </div>
            {establishments.length > 1 ? (
              <label>
                Estabelecimento ativo
                <select
                  value={establishmentId ?? ""}
                  disabled={switchingStoreBusy}
                  onChange={e => {
                    const chosen = establishments.find(item => item.id === e.target.value);
                    if (chosen) void handleSwitchEstablishment(chosen);
                  }}
                >
                  {establishments.map(est => (
                    <option key={est.id} value={est.id}>
                      {est.name}
                    </option>
                  ))}
                </select>
                {switchingStoreBusy && (
                  <span className="field-hint">Alternando loja e carregando dados...</span>
                )}
              </label>
            ) : (
              activeEstablishment && (
                <div className="auth-actions" style={{ marginBottom: "14px" }}>
                  <span className="role-badge">Loja ativa: {activeEstablishment.name}</span>
                </div>
              )
            )}
            <form onSubmit={e => void saveSettings(e)} noValidate>
              <label>
                Nome da confeitaria
                <input
                  value={shopName}
                  onChange={e => setShopName(e.target.value)}
                  placeholder="Ex.: Doce com Você"
                  disabled={!canManageSettings}
                />
                <span className="field-hint">Atualiza o nome no menu lateral e no cabeçalho superior.</span>
              </label>
              <label>
                WhatsApp para contato <span className="field-hint">(opcional)</span>
                <input
                  value={whatsapp}
                  onChange={e => setWhatsapp(e.target.value)}
                  placeholder="(11) 99999-0000"
                  disabled={!canManageSettings}
                />
              </label>
              <label>
                E-mail para contato <span className="field-hint">(opcional)</span>
                <input
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="contato@suaconfeitaria.com"
                  disabled={!canManageSettings}
                />
              </label>
              <label className="checkbox-inline">
                <input
                  type="checkbox"
                  checked={seasonalDecorEnabled}
                  onChange={e => setSeasonalDecorEnabled(e.target.checked)}
                  disabled={!canManageSettings}
                />
                Exibir decoração sazonal no menu lateral
              </label>
              {canManageSettings ? (
                <button className="primary-btn" type="submit">
                  <Save size={16} /> Salvar alterações
                </button>
              ) : (
                <div className="soft-note">
                  <Lock size={15} />
                  Apenas proprietários e gerentes podem editar os dados do estabelecimento.
                </div>
              )}
            </form>

            {userRole === "owner" && (
              <div className="subform-box" style={{ marginTop: "18px" }}>
                <h4>Criar novo estabelecimento</h4>
                <div className="table-actions-row">
                  <input
                    value={newShopName}
                    onChange={e => setNewShopName(e.target.value)}
                    placeholder="Ex.: Filial Centro"
                    style={{ flex: 1 }}
                  />
                  <button
                    type="button"
                    className="outline-btn"
                    disabled={creatingShopBusy}
                    onClick={() => void handleCreateNewEstablishment()}
                  >
                    <Plus size={14} /> {creatingShopBusy ? "Criando..." : "Criar loja"}
                  </button>
                </div>
              </div>
            )}
          </div>
          <div className="card settings-card">
            <div className="settings-heading">
              <span className="settings-icon">
                <UserRound size={19} />
              </span>
              <div>
                <h3>Conta e acesso</h3>
                <p>Sessão autenticada e permissões do estabelecimento.</p>
              </div>
            </div>

            <div className="account-row">
              <div className="avatar">{brandInitials}</div>
              <div>
                <b>{sessionUser?.email ?? activeShopName}</b>
                <small>
                  {schemaMissing
                    ? "Autenticado · tabelas SQL não encontradas"
                    : syncBusy
                    ? "Sincronizando dados..."
                    : "Conectado ao Supabase"}
                </small>
              </div>
              <Status value={schemaMissing ? "Tabelas pendentes" : "Conectado"} />
            </div>

            {userRole && (
              <div className="auth-actions" style={{ marginTop: "14px" }}>
                <span className="role-badge">Perfil: {ROLE_LABELS[userRole]}</span>
              </div>
            )}

            {sessionUser && (
              <div className="copy-id-row">
                <span>User ID:</span>
                <code>{sessionUser.id}</code>
                <button
                  type="button"
                  className="select-btn"
                  onClick={() => void copyCurrentUserId()}
                >
                  <Copy size={12} /> Copiar
                </button>
              </div>
            )}

            <div className="auth-actions" style={{ marginTop: "16px" }}>
              {schemaMissing && sessionUser && (
                <button
                  className="primary-btn"
                  type="button"
                  onClick={() => void loadSupabaseWorkspace(sessionUser, establishmentId ?? undefined)}
                >
                  Verificar tabelas novamente
                </button>
              )}
              {sessionUser && (
                <button className="outline-btn" type="button" onClick={handleSignOut}>
                  <LogOut size={15} /> Sair da conta
                </button>
              )}
            </div>

            <div className="soft-note">
              <Settings size={15} />
              {workspaceError
                ? workspaceError
                : schemaMissing
                ? "Projeto conectado, mas as tabelas ainda não foram localizadas. Verifique o schema no Supabase."
                : "Dados isolados por estabelecimento com autenticação e políticas RLS ativas."}
            </div>
          </div>
        </div>

        <div className="card settings-card settings-team-card">
          <div className="settings-heading">
            <span className="settings-icon">
              <UsersRound size={19} />
            </span>
            <div>
              <h3>Equipe e permissões</h3>
              <p>Membros vinculados a {activeShopName} ({members.length})</p>
            </div>
          </div>

          {userRole === "owner" ? (
            <div className="subform-box" style={{ marginBottom: "14px" }}>
              <h4>Adicionar membro por User ID</h4>
              <div className="inline-add-member">
                <input
                  value={newMemberUserId}
                  onChange={e => setNewMemberUserId(e.target.value)}
                  placeholder="Cole o User ID (UUID) do colaborador"
                />
                <select
                  value={newMemberRole}
                  onChange={e => setNewMemberRole(e.target.value as "manager" | "staff")}
                >
                  <option value="staff">Equipe</option>
                  <option value="manager">Gerente</option>
                </select>
                <button
                  type="button"
                  className="primary-btn"
                  disabled={teamBusy}
                  onClick={() => void handleAddMember()}
                >
                  <Plus size={15} /> Adicionar
                </button>
              </div>
              <span className="field-hint">
                O colaborador deve possuir uma conta criada no sistema e informar seu User ID exibido em Configurações. Por privacidade do Supabase Auth, e-mails de terceiros não são expostos no painel.
              </span>
            </div>
          ) : (
            <div className="soft-note" style={{ marginTop: 0, marginBottom: "14px" }}>
              <Lock size={15} /> Apenas o proprietário do estabelecimento pode adicionar, alterar ou remover membros da equipe.
            </div>
          )}

          <div className="sublist" style={{ marginBottom: 0 }}>
            {members.map(member => {
              const isSelf = member.user_id === sessionUser?.id;
              const canEditMember = userRole === "owner" && !isSelf && member.role !== "owner";
              const shortId = `ID ${member.user_id.slice(0, 8)}…`;
              const displayLabel = isSelf
                ? `${selfDisplayName} (Você)`
                : member.role === "owner"
                ? `Proprietário · ${shortId}`
                : `${ROLE_LABELS[member.role]} · ${shortId}`;
              return (
                <div className="sublist-row-stack" key={member.id}>
                  <div className="sublist-row">
                    <div className="sublist-main">
                      <b title={member.user_id}>{displayLabel}</b>
                      <small>
                        Perfil: <b>{ROLE_LABELS[member.role]}</b> · Desde{" "}
                        {new Date(member.created_at).toLocaleDateString("pt-BR")}
                        {!isSelf ? ` · UUID: ${member.user_id}` : ""}
                      </small>
                    </div>
                    {canEditMember ? (
                      <div className="sublist-actions">
                        <select
                          className="compact-select"
                          value={member.role}
                          disabled={teamBusy}
                          onChange={e =>
                            void handleUpdateMemberRole(
                              member,
                              e.target.value as "manager" | "staff"
                            )
                          }
                        >
                          <option value="staff">Equipe</option>
                          <option value="manager">Gerente</option>
                        </select>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label="Remover membro"
                          disabled={teamBusy}
                          onClick={() =>
                            setConfirmRemoveMemberId(prev =>
                              prev === member.id ? null : member.id
                            )
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    ) : (
                      <span className="role-badge">{ROLE_LABELS[member.role]}</span>
                    )}
                  </div>
                  {confirmRemoveMemberId === member.id && (
                    <div className="confirm-banner">
                      <span>Remover este colaborador da equipe de {activeShopName}?</span>
                      <div className="confirm-banner-actions">
                        <button
                          type="button"
                          className="outline-btn"
                          onClick={() => setConfirmRemoveMemberId(null)}
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          className="outline-btn danger-btn"
                          disabled={teamBusy}
                          onClick={() => void handleRemoveMember(member)}
                        >
                          <Trash2 size={13} /> Confirmar remoção
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {members.length === 0 && (
              <div className="soft-note" style={{ marginTop: 0 }}>
                <UsersRound size={15} /> Nenhum membro listado neste estabelecimento.
              </div>
            )}
          </div>
        </div>
      </>
    );
  };

  const pageContent: Record<Page, () => ReactNode> = {
    Dashboard: renderDashboard,
    Pedidos: renderOrders,
    Entregas: renderDeliveries,
    Produção: renderProduction,
    "Produtos e estoque": renderInventory,
    Clientes: renderCustomers,
    Relatórios: renderReports,
    Configurações: renderSettings
  };

  const isWarmSurface = page === "Pedidos" || page === "Entregas";

  if (!isSupabaseConfigured) {
    return (
      <div className="auth-screen">
        <div className="card auth-card">
          <div className="auth-brand-head">
            <span className="auth-brand-mark">
              <CakeSlice size={23} />
            </span>
            <div>
              <h1>
                encomenda<span>fácil</span>
              </h1>
              <p>Gestão para confeitarias</p>
            </div>
          </div>
          <div className="auth-error">
            As variáveis públicas do Supabase (`VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`) não estão configuradas neste ambiente.
          </div>
        </div>
      </div>
    );
  }

  if (authChecking || (sessionUser && syncBusy && !establishmentId && !schemaMissing && !workspaceError)) {
    return (
      <div className="auth-screen">
        <div className="card auth-card">
          <div className="auth-brand-head">
            <span className="auth-brand-mark">
              <CakeSlice size={23} />
            </span>
            <div>
              <h1>
                encomenda<span>fácil</span>
              </h1>
              <p>Conectando à sua confeitaria...</p>
            </div>
          </div>
          <div className="soft-note">
            <Sparkles size={15} /> Carregando sessão e dados do estabelecimento.
          </div>
        </div>
      </div>
    );
  }

  if (sessionUser && passwordRecoveryMode) {
    return (
      <div className="auth-screen">
        <div className="card auth-card">
          <div className="auth-brand-head">
            <span className="auth-brand-mark">
              <CakeSlice size={23} />
            </span>
            <div>
              <h1>
                encomenda<span>fácil</span>
              </h1>
              <p>Definir uma nova senha de acesso</p>
            </div>
          </div>

          {recoveryError && <div className="auth-error">{recoveryError}</div>}

          <form onSubmit={handleUpdateRecoveryPassword}>
            <label>
              Nova senha
              <input
                type="password"
                value={newRecoveryPassword}
                onChange={e => setNewRecoveryPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                autoComplete="new-password"
              />
            </label>
            <label>
              Confirmar nova senha
              <input
                type="password"
                value={confirmRecoveryPassword}
                onChange={e => setConfirmRecoveryPassword(e.target.value)}
                placeholder="Repita a nova senha"
                autoComplete="new-password"
              />
            </label>
            <button className="primary-btn auth-submit-btn" type="submit" disabled={recoveryBusy}>
              {recoveryBusy ? "Salvando..." : "Salvar nova senha"}
            </button>
          </form>

          <div className="auth-link-row">
            <button
              type="button"
              className="text-btn"
              onClick={() => void handleSignOut()}
            >
              Cancelar e voltar ao login
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!sessionUser) {
    return (
      <div className="auth-screen">
        <div className="card auth-card">
          <div className="auth-brand-head">
            <span className="auth-brand-mark">
              <CakeSlice size={23} />
            </span>
            <div>
              <h1>
                encomenda<span>fácil</span>
              </h1>
              <p>Gestão simples para sua confeitaria</p>
            </div>
          </div>

          {authMode !== "reset" && (
            <div className="auth-tabs" role="tablist">
              <button
                type="button"
                className={`auth-tab ${authMode === "login" ? "active" : ""}`}
                onClick={() => {
                  setAuthMode("login");
                  setAuthError("");
                  setAuthInfo("");
                }}
              >
                Entrar
              </button>
              <button
                type="button"
                className={`auth-tab ${authMode === "signup" ? "active" : ""}`}
                onClick={() => {
                  setAuthMode("signup");
                  setAuthError("");
                  setAuthInfo("");
                }}
              >
                Criar conta
              </button>
            </div>
          )}

          {authError && <div className="auth-error">{authError}</div>}
          {authInfo && <div className="auth-success">{authInfo}</div>}

          <form onSubmit={handleAuthSubmit}>
            {authMode === "signup" && (
              <label>
                Nome da confeitaria
                <input
                  type="text"
                  value={authShopName}
                  onChange={e => setAuthShopName(e.target.value)}
                  placeholder="Ex.: Doce com Você"
                />
              </label>
            )}
            <label>
              E-mail
              <input
                type="email"
                value={authEmail}
                onChange={e => setAuthEmail(e.target.value)}
                placeholder="voce@suaconfeitaria.com"
                autoComplete="email"
              />
            </label>
            {authMode !== "reset" && (
              <label>
                Senha
                <input
                  type="password"
                  value={authPassword}
                  onChange={e => setAuthPassword(e.target.value)}
                  placeholder="Mínimo 6 caracteres"
                  autoComplete={authMode === "login" ? "current-password" : "new-password"}
                />
              </label>
            )}

            <button className="primary-btn auth-submit-btn" type="submit" disabled={authBusy}>
              {authBusy
                ? "Processando..."
                : authMode === "login"
                ? "Entrar na confeitaria"
                : authMode === "signup"
                ? "Criar minha conta"
                : "Enviar link de recuperação"}
            </button>
          </form>

          <div className="auth-link-row">
            {authMode === "login" ? (
              <button
                type="button"
                className="text-btn"
                onClick={() => {
                  setAuthMode("reset");
                  setAuthError("");
                  setAuthInfo("");
                }}
              >
                Esqueci minha senha
              </button>
            ) : (
              <button
                type="button"
                className="text-btn"
                onClick={() => {
                  setAuthMode("login");
                  setAuthError("");
                  setAuthInfo("");
                }}
              >
                Voltar para o login
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const stockAlertsCount =
    inventoryAlerts.length > 0
      ? inventoryAlerts.length
      : dbProducts.filter(p => p.inventory && p.inventory.level !== "ok").length;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileOpen ? "open" : ""}`}>
        <div className="brand">
          <span className="brand-mark">
            <CakeSlice size={22} />
          </span>
          <div className="brand-text">
            {renderBrandTitle()}
            <small>GESTÃO PARA CONFEITARIAS</small>
          </div>
          <button type="button" className="mobile-close" onClick={() => setMobileOpen(false)} aria-label="Fechar menu">
            <X size={18} />
          </button>
        </div>

        <div className="nav-caption">MENU PRINCIPAL</div>
        <nav>
          {nav.map(({ name, icon: Icon }) => (
            <button
              key={name}
              type="button"
              className={`nav-item ${page === name ? "active" : ""}`}
              onClick={() => navigateToPage(name)}
            >
              <Icon size={18} />
              <span>{name}</span>
              {name === "Pedidos" && <i className="nav-count">{orders.length}</i>}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="help-card">
            <div className="help-card-header">
              <div className="help-icon">
                <Sparkles size={13} />
                <span>Inspiração</span>
              </div>
              {seasonalDecorEnabled && <SeasonalDecor />}
            </div>
            <b>Pequenos detalhes, grandes momentos.</b>
            <p>Organize sua rotina e tenha mais tempo para criar.</p>
          </div>

          <div className="sidebar-profile-wrap">
            {profileMenuOpen && (
              <div className="profile-menu" role="menu">
                <button
                  type="button"
                  className="profile-menu-item"
                  onClick={() => navigateToPage("Configurações")}
                >
                  <Settings size={14} /> Configurações e equipe
                </button>
                {establishments.length > 1 && (
                  <div className="profile-menu-stores">
                    <span>Trocar estabelecimento</span>
                    {establishments.map(est => (
                      <button
                        key={est.id}
                        type="button"
                        className={`profile-menu-item ${est.id === establishmentId ? "active" : ""}`}
                        disabled={switchingStoreBusy}
                        onClick={() => void handleSwitchEstablishment(est)}
                      >
                        <Store size={13} /> {est.name}
                      </button>
                    ))}
                  </div>
                )}
                {sessionUser && (
                  <button
                    type="button"
                    className="profile-menu-item danger"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      void handleSignOut();
                    }}
                  >
                    <LogOut size={14} /> Sair da conta
                  </button>
                )}
              </div>
            )}
            <button
              type="button"
              className="profile profile-btn"
              aria-expanded={profileMenuOpen}
              aria-label="Menu da conta e estabelecimento"
              onClick={() => setProfileMenuOpen(prev => !prev)}
            >
              <div className="avatar small">{brandInitials}</div>
              <div className="profile-meta">
                <b>{activeShopName}</b>
                <small>{userRole ? ROLE_LABELS[userRole] : "Gestão do ateliê"}</small>
              </div>
              <MoreHorizontal size={18} />
            </button>
          </div>
        </div>
      </aside>

      {mobileOpen && <div className="scrim" onClick={() => setMobileOpen(false)} />}

      <main className={`main-area ${isWarmSurface ? "surface-warm" : ""}`}>
        <header className="topbar">
          <button type="button" className="mobile-menu" onClick={() => setMobileOpen(true)} aria-label="Abrir menu">
            <Menu size={21} />
          </button>
          <div className="breadcrumb">
            <span className="topbar-brand">{activeShopName}</span>
            <span className="sep">/</span>
            <b>{page}</b>
          </div>
          <div className="top-actions">
            <span className="today-label">
              <CalendarDays size={15} /> {formatTodayTopbarLabel()}
            </span>
            <button
              type="button"
              className="notification"
              onClick={() => {
                if (stockAlertsCount > 0) {
                  navigateToPage("Produtos e estoque", { stockFilter: "alertas" });
                  notify(`Exibindo ${stockAlertsCount} alerta(s) de estoque.`);
                } else {
                  notify("Nenhum alerta de estoque no momento.");
                }
              }}
              aria-label={
                stockAlertsCount > 0
                  ? `${stockAlertsCount} alerta(s) de estoque`
                  : "Sem alertas de estoque"
              }
            >
              <Bell size={18} />
              {stockAlertsCount > 0 && <i />}
            </button>
            <button
              type="button"
              className="top-avatar"
              title={`${activeShopName} · Configurações`}
              aria-label="Abrir configurações da conta"
              onClick={() => navigateToPage("Configurações")}
            >
              {brandInitials}
            </button>
          </div>
        </header>

        <div className="content">{pageContent[page]()}</div>

        <footer>
          © {new Date().getFullYear()} {activeShopName} <span>Feito para facilitar sua rotina ♡</span>
        </footer>
      </main>

      {toast && (
        <div className="toast">
          <CheckCircle2 size={17} />
          {toast}
        </div>
      )}

      {newOrderOpen && (
        <div className="modal-backdrop" onClick={closeNewOrderModal}>
          <div className="modal modal-wide card" onClick={e => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2>Novo pedido</h2>
                <p>Registre a encomenda e vincule cliente ou itens do catálogo.</p>
              </div>
              <button type="button" className="icon-btn" onClick={closeNewOrderModal} aria-label="Fechar modal">
                <X size={19} />
              </button>
            </div>

            <form onSubmit={e => void addOrder(e)} noValidate>
              {dbCustomers.length > 0 && (
                <label>
                  Cliente cadastrado <span className="field-hint">(opcional)</span>
                  <select
                    value={newOrderCustomerId}
                    onChange={e => {
                      const id = e.target.value;
                      setNewOrderCustomerId(id);
                      const found = dbCustomers.find(c => c.id === id);
                      if (found) setNewCustomer(found.name);
                    }}
                  >
                    <option value="">Selecionar cliente ou digitar abaixo</option>
                    {dbCustomers.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label>
                Nome do cliente
                <input
                  value={newCustomer}
                  onChange={e => {
                    const val = e.target.value;
                    setNewCustomer(val);
                    if (newOrderCustomerId) {
                      const linked = dbCustomers.find(c => c.id === newOrderCustomerId);
                      if (!linked || linked.name !== val) {
                        setNewOrderCustomerId("");
                      }
                    }
                  }}
                  placeholder="Ex.: Maria Oliveira"
                />
              </label>

              {activeCatalogProducts.length > 0 && (
                <div className="subform-box" style={{ marginBottom: "15px" }}>
                  <h4>Itens do catálogo (opcional)</h4>
                  <div className="form-row">
                    <label>
                      Produto
                      <select
                        value={newOrderPickerProductId}
                        onChange={e => setNewOrderPickerProductId(e.target.value)}
                      >
                        {activeCatalogProducts.map(p => (
                          <option key={p.product.id} value={p.product.id}>
                            {p.product.name} ({money(Number(p.product.sale_price))})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Quantidade
                      <div className="table-actions-row">
                        <input
                          type="number"
                          min="0.001"
                          step="0.001"
                          value={newOrderPickerQty}
                          onChange={e => setNewOrderPickerQty(e.target.value)}
                        />
                        <button type="button" className="outline-btn" onClick={addDraftOrderItem}>
                          <Plus size={14} /> Incluir
                        </button>
                      </div>
                    </label>
                  </div>
                  <label style={{ marginBottom: newOrderItems.length > 0 ? "12px" : 0 }}>
                    Observação do item <span className="field-hint">(opcional)</span>
                    <input
                      value={newOrderPickerNotes}
                      onChange={e => setNewOrderPickerNotes(e.target.value)}
                      placeholder="Ex.: Sem morango, escrita em dourado"
                    />
                  </label>

                  {newOrderItems.length > 0 && (
                    <div className="sublist" style={{ marginBottom: 0 }}>
                      {newOrderItems.map(entry => {
                        const prod = dbProducts.find(p => p.product.id === entry.product_id)?.product;
                        return (
                          <div className="sublist-row" key={entry.product_id}>
                            <div className="sublist-main">
                              <b>{prod?.name ?? "Produto"}</b>
                              <small>
                                {entry.quantity} × {money(Number(prod?.sale_price ?? 0))} ={" "}
                                <b>{money(Number(prod?.sale_price ?? 0) * entry.quantity)}</b>
                                {entry.notes ? ` · ${entry.notes}` : ""}
                              </small>
                            </div>
                            <div className="sublist-actions">
                              <input
                                type="number"
                                min="0.001"
                                step="0.001"
                                className="compact-qty-input"
                                aria-label={`Quantidade de ${prod?.name ?? "item"}`}
                                value={entry.quantity}
                                onChange={e => {
                                  const nextQty = Number(e.target.value);
                                  if (!Number.isFinite(nextQty) || nextQty <= 0) return;
                                  setNewOrderItems(prev =>
                                    prev.map(i =>
                                      i.product_id === entry.product_id
                                        ? { ...i, quantity: Number(nextQty.toFixed(3)) }
                                        : i
                                    )
                                  );
                                }}
                              />
                              <button
                                type="button"
                                className="select-btn"
                                onClick={() =>
                                  setNewOrderItems(prev =>
                                    prev.filter(i => i.product_id !== entry.product_id)
                                  )
                                }
                              >
                                Remover
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <label>
                Resumo da encomenda {newOrderItems.length > 0 && <span className="field-hint">(opcional com itens)</span>}
                <input
                  value={newItem}
                  onChange={e => setNewItem(e.target.value)}
                  placeholder="Ex.: Bolo de aniversário 2kg"
                />
              </label>

              <div className="form-row">
                <label>
                  Data de entrega
                  <input type="date" value={newDate} onChange={e => setNewDate(e.target.value)} />
                </label>
                <label>
                  Horário
                  <input
                    type="time"
                    value={newOrderTime}
                    onChange={e => setNewOrderTime(e.target.value)}
                  />
                </label>
              </div>

              <div className="form-row">
                <label>
                  Valor total (R$)
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0,00"
                    value={newOrderItems.length > 0 ? String(newOrderComputedItemsTotal) : newAmount}
                    onChange={e => setNewAmount(e.target.value)}
                    disabled={newOrderItems.length > 0}
                  />
                </label>
                <label>
                  Endereço de entrega <span className="field-hint">(opcional)</span>
                  <input
                    value={newOrderAddress}
                    onChange={e => setNewOrderAddress(e.target.value)}
                    placeholder="Ex.: Rua das Flores, 120"
                  />
                </label>
              </div>

              <label>
                Observações <span className="field-hint">(opcional)</span>
                <input
                  value={newOrderNotes}
                  onChange={e => setNewOrderNotes(e.target.value)}
                  placeholder="Recheio, cobertura ou recado no cartão"
                />
              </label>

              <div className="modal-actions">
                <button type="button" className="outline-btn" onClick={closeNewOrderModal}>
                  Cancelar
                </button>
                <button type="submit" className="primary-btn" disabled={newOrderBusy}>
                  <Plus size={16} /> {newOrderBusy ? "Salvando..." : "Criar pedido"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selectedOrderId &&
        establishmentId &&
        sessionUser?.id &&
        (() => {
          const activeOrder = orders.find(o => o.id === selectedOrderId);
          if (!activeOrder) return null;
          return (
            <OrderDetailsModal
              order={activeOrder}
              items={orderItems.filter(i => i.order_id === activeOrder.id)}
              payments={payments.filter(p => p.order_id === activeOrder.id)}
              products={dbProducts}
              customers={dbCustomers}
              establishmentId={establishmentId}
              userId={sessionUser.id}
              userRole={userRole}
              onClose={() => setSelectedOrderId(null)}
              onUpdated={refreshWorkspaceData}
              onNotify={notify}
            />
          );
        })()}

      {deliveryModalOpen && establishmentId && (
        <DeliveryModal
          establishmentId={establishmentId}
          orders={orders}
          existingDeliveries={deliveries}
          editingDelivery={editingDelivery}
          onOpenNewOrder={openNewOrderModal}
          onClose={() => {
            setDeliveryModalOpen(false);
            setEditingDelivery(null);
          }}
          onSaved={refreshWorkspaceData}
          onNotify={notify}
        />
      )}

      {productModalOpen && establishmentId && (
        <ProductInventoryModal
          establishmentId={establishmentId}
          userRole={userRole}
          editingItem={editingProduct}
          onClose={() => {
            setProductModalOpen(false);
            setEditingProduct(null);
          }}
          onSaved={refreshWorkspaceData}
          onNotify={notify}
        />
      )}

      {stockMovementOpen && establishmentId && (
        <StockMovementModal
          establishmentId={establishmentId}
          products={dbProducts}
          onClose={() => setStockMovementOpen(false)}
          onSaved={refreshWorkspaceData}
          onNotify={notify}
          onOpenNewProduct={
            canManageSettings
              ? () => {
                  setEditingProduct(null);
                  setProductModalOpen(true);
                }
              : undefined
          }
        />
      )}

      {productionTaskModalOpen && establishmentId && (
        <ProductionTaskModal
          establishmentId={establishmentId}
          orders={orders}
          tasks={productionTasks}
          onClose={() => setProductionTaskModalOpen(false)}
          onSaved={refreshWorkspaceData}
          onNotify={notify}
          onOpenNewOrder={openNewOrderModal}
        />
      )}

      {customerModalOpen && establishmentId && (
        <CustomerModal
          establishmentId={establishmentId}
          userRole={userRole}
          editingCustomer={editingCustomer}
          customerOrders={
            editingCustomer
              ? orders
                  .filter(o => o.customer_id === editingCustomer.id)
                  .sort((a, b) => b.delivery_date.localeCompare(a.delivery_date))
              : []
          }
          onOpenOrder={orderId => {
            setCustomerModalOpen(false);
            setEditingCustomer(null);
            setSelectedOrderId(orderId);
          }}
          onClose={() => {
            setCustomerModalOpen(false);
            setEditingCustomer(null);
          }}
          onSaved={refreshWorkspaceData}
          onNotify={notify}
        />
      )}

      {expenseModalOpen && establishmentId && sessionUser?.id && (
        <ExpenseModal
          establishmentId={establishmentId}
          userId={sessionUser.id}
          editingExpense={editingExpense}
          onClose={() => {
            setExpenseModalOpen(false);
            setEditingExpense(null);
          }}
          onSaved={refreshWorkspaceData}
          onNotify={notify}
        />
      )}
    </div>
  );
}

function OrdersTable({
  orders,
  showCustomerAvatar = false,
  onAdvanceStatus,
  onSelectOrder
}: {
  orders: OrderRecord[];
  showCustomerAvatar?: boolean;
  onAdvanceStatus?: (order: OrderRecord) => void;
  onSelectOrder?: (order: OrderRecord) => void;
}) {
  const nextLabel = (status: OrderStatus) =>
    status === "Confirmado"
      ? "Iniciar"
      : status === "Em produção"
      ? "Pronto"
      : status === "Pronto"
      ? "Entregar"
      : "";

  const showActionsCol = Boolean(onAdvanceStatus || onSelectOrder);

  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>CÓDIGO</th>
            <th>CLIENTE</th>
            <th>ENCOMENDA</th>
            <th>ENTREGA</th>
            <th>VALOR</th>
            <th>STATUS</th>
            {showActionsCol && <th>AÇÃO</th>}
          </tr>
        </thead>
        <tbody>
          {orders.map((o, idx) => (
            <tr key={o.id}>
              <td>
                <span className="order-code-tag">{o.code}</span>
              </td>
              <td>
                {showCustomerAvatar ? (
                  <div className="order-customer-cell">
                    <span className={`mini-avatar ${idx % 3 === 1 ? "tone-1" : idx % 3 === 2 ? "tone-2" : ""}`}>
                      {getBrandInitials(o.customer_name)}
                    </span>
                    <b>{o.customer_name}</b>
                  </div>
                ) : (
                  <b>{o.customer_name}</b>
                )}
              </td>
              <td>{o.item_summary}</td>
              <td>
                <span className="date-cell">
                  {dateBR(o.delivery_date)} <small>{o.delivery_time.slice(0, 5)}</small>
                </span>
              </td>
              <td className="amount">
                {money(Number(o.amount))}
                <span className="payment-sublabel">
                  {o.payment_status}
                  {o.pending_amount > 0 && o.payment_status !== "Pago"
                    ? ` · falta ${money(Number(o.pending_amount))}`
                    : ""}
                </span>
              </td>
              <td>
                <Status value={o.status} />
              </td>
              {showActionsCol && (
                <td>
                  <div className="table-actions-row">
                    {onAdvanceStatus &&
                      (o.status !== "Entregue" ? (
                        <button className="row-advance-btn" onClick={() => onAdvanceStatus(o)}>
                          {nextLabel(o.status)} <ArrowUpRight size={12} />
                        </button>
                      ) : (
                        <span className="row-done-label">Finalizado</span>
                      ))}
                    {onSelectOrder && (
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Abrir detalhes de ${o.code}`}
                        onClick={() => onSelectOrder(o)}
                      >
                        <MoreHorizontal size={16} />
                      </button>
                    )}
                  </div>
                </td>
              )}
            </tr>
          ))}
          {orders.length === 0 && (
            <tr>
              <td colSpan={showActionsCol ? 7 : 6} className="empty">
                Nenhum pedido encontrado.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
