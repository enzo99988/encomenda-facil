export type EstablishmentRole = "owner" | "manager" | "staff";

export type OrderStatus = "Confirmado" | "Em produção" | "Pronto" | "Entregue";
export type OrderPaymentStatus = "Pendente" | "Parcial" | "Pago";

export type PaymentMethod =
  | "Dinheiro"
  | "Pix"
  | "Cartão de crédito"
  | "Cartão de débito"
  | "Transferência"
  | "Outro";

export type PaymentStatus = "Pendente" | "Pago" | "Cancelado" | "Estornado";

export type StockLevel = "ok" | "low" | "critical" | "overstock";
export type ProductionStage = "A preparar" | "Em produção" | "Prontos" | "Concluído";
export type DeliveryStatus = "Agendada" | "Em rota" | "Entregue" | "Cancelada";

/** 1. Estabelecimentos */
export type Establishment = {
  id: string;
  name: string;
  slug: string;
  owner_id: string;
  created_at: string;
  updated_at: string;
};

/** 1.1 Membros do Estabelecimento (RBAC) */
export type EstablishmentMemberRecord = {
  id: string;
  establishment_id: string;
  user_id: string;
  role: EstablishmentRole;
  created_at: string;
};

/** 2. Configurações do Estabelecimento */
export type EstablishmentSettingsRecord = {
  id: string;
  establishment_id: string;
  shop_name: string;
  whatsapp: string | null;
  email: string | null;
  seasonal_decor_enabled: boolean;
  updated_at: string;
};

/** 3. Clientes */
export type CustomerRecord = {
  id: string;
  establishment_id: string;
  name: string;
  initials: string;
  phone: string | null;
  email: string | null;
  total_orders: number;
  total_spent: number;
  since_label: string | null;
  created_at: string;
  updated_at: string;
};

/** 4. Produtos */
export type ProductRecord = {
  id: string;
  establishment_id: string;
  name: string;
  category: string;
  unit: string;
  cost_price: number;
  sale_price: number;
  active: boolean;
  created_at: string;
  updated_at: string;
};

/** 5. Estoque */
export type InventoryItemRecord = {
  id: string;
  establishment_id: string;
  product_id: string;
  quantity: number;
  min_quantity: number;
  max_quantity: number | null;
  level: StockLevel;
  updated_at: string;
};

/** 6. Pedidos */
export type OrderRecord = {
  id: string;
  establishment_id: string;
  customer_id: string | null;
  code: string;
  customer_name: string;
  item_summary: string;
  delivery_date: string;
  delivery_time: string;
  amount: number;
  total_cost: number;
  paid_amount: number;
  pending_amount: number;
  payment_status: OrderPaymentStatus;
  status: OrderStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

/** 7. Itens dos Pedidos */
export type OrderItemRecord = {
  id: string;
  establishment_id: string;
  order_id: string;
  product_id: string;
  product_name: string | null;
  quantity: number;
  unit_price: number;
  unit_cost: number;
  subtotal: number;
  total_cost: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

/** 8. Pagamentos */
export type PaymentRecord = {
  id: string;
  establishment_id: string;
  order_id: string;
  amount: number;
  payment_method: PaymentMethod;
  payment_date: string;
  status: PaymentStatus;
  notes: string | null;
  recorded_by: string;
  created_at: string;
  updated_at: string;
};

/** 9. Despesas */
export type ExpenseRecord = {
  id: string;
  establishment_id: string;
  description: string;
  category: string;
  amount: number;
  expense_date: string;
  payment_method: string | null;
  notes: string | null;
  recorded_by: string;
  created_at: string;
  updated_at: string;
};

/** 10. Produção */
export type ProductionTaskRecord = {
  id: string;
  establishment_id: string;
  order_id: string;
  stage: ProductionStage;
  scheduled_date: string;
  scheduled_time: string;
  notes: string | null;
  updated_at: string;
};

/** 11. Entregas */
export type DeliveryRecord = {
  id: string;
  establishment_id: string;
  order_id: string;
  scheduled_date: string;
  scheduled_time: string;
  address: string | null;
  status: DeliveryStatus;
  dispatched_at: string | null;
  delivered_at: string | null;
  updated_at: string;
};

/** Views analíticas */
export type InventoryAlertView = {
  id: string;
  establishment_id: string;
  product_id: string;
  product_name: string;
  category: string;
  unit: string;
  quantity: number;
  min_quantity: number;
  max_quantity: number | null;
  level: StockLevel;
  alert_label: string;
  updated_at: string;
};

export type OrderFinancialSummaryView = {
  order_id: string;
  establishment_id: string;
  code: string;
  customer_name: string;
  delivery_date: string;
  order_status: OrderStatus;
  total_amount: number;
  total_cost: number;
  gross_profit: number;
  paid_amount: number;
  pending_amount: number;
  payment_status: OrderPaymentStatus;
};

export type MonthlyFinancialSummaryView = {
  establishment_id: string;
  period_month: string;
  total_revenue: number;
  total_received: number;
  total_pending: number;
  total_product_cost: number;
  total_expenses: number;
  net_profit: number;
};

export type Database = {
  public: {
    Tables: {
      establishments: {
        Row: Establishment;
        Insert: Omit<Establishment, "id" | "created_at" | "updated_at">;
        Update: Partial<Omit<Establishment, "id" | "created_at" | "updated_at">>;
        Relationships: [];
      };
      establishment_members: {
        Row: EstablishmentMemberRecord;
        Insert: Omit<EstablishmentMemberRecord, "id" | "created_at">;
        Update: Partial<Omit<EstablishmentMemberRecord, "id" | "establishment_id" | "user_id" | "created_at">>;
        Relationships: [];
      };
      establishment_settings: {
        Row: EstablishmentSettingsRecord;
        Insert: Omit<EstablishmentSettingsRecord, "id" | "updated_at">;
        Update: Partial<Omit<EstablishmentSettingsRecord, "id" | "establishment_id" | "updated_at">>;
        Relationships: [];
      };
      customers: {
        Row: CustomerRecord;
        Insert: Omit<CustomerRecord, "id" | "total_orders" | "total_spent" | "created_at" | "updated_at"> & {
          total_orders?: number;
          total_spent?: number;
        };
        Update: Partial<
          Omit<CustomerRecord, "id" | "establishment_id" | "total_orders" | "total_spent" | "created_at" | "updated_at">
        >;
        Relationships: [];
      };
      products: {
        Row: ProductRecord;
        Insert: Omit<ProductRecord, "id" | "created_at" | "updated_at">;
        Update: Partial<Omit<ProductRecord, "id" | "establishment_id" | "created_at" | "updated_at">>;
        Relationships: [];
      };
      inventory_items: {
        Row: InventoryItemRecord;
        Insert: Omit<InventoryItemRecord, "id" | "level" | "updated_at" | "max_quantity"> & {
          max_quantity?: number | null;
          level?: StockLevel;
        };
        Update: Partial<Omit<InventoryItemRecord, "id" | "establishment_id" | "updated_at">>;
        Relationships: [];
      };
      orders: {
        Row: OrderRecord;
        Insert: Omit<
          OrderRecord,
          | "id"
          | "total_cost"
          | "paid_amount"
          | "pending_amount"
          | "payment_status"
          | "created_at"
          | "updated_at"
        > & {
          total_cost?: number;
          paid_amount?: number;
          payment_status?: OrderPaymentStatus;
        };
        Update: Partial<
          Omit<
            OrderRecord,
            "id" | "establishment_id" | "paid_amount" | "pending_amount" | "payment_status" | "created_at" | "updated_at"
          >
        >;
        Relationships: [];
      };
      order_items: {
        Row: OrderItemRecord;
        Insert: Omit<
          OrderItemRecord,
          "id" | "product_name" | "unit_price" | "unit_cost" | "subtotal" | "total_cost" | "created_at" | "updated_at"
        > & {
          product_name?: string | null;
          unit_price?: number;
          unit_cost?: number;
        };
        Update: Partial<
          Omit<OrderItemRecord, "id" | "establishment_id" | "order_id" | "subtotal" | "total_cost" | "created_at" | "updated_at">
        >;
        Relationships: [];
      };
      payments: {
        Row: PaymentRecord;
        Insert: Omit<PaymentRecord, "id" | "recorded_by" | "payment_date" | "created_at" | "updated_at"> & {
          recorded_by?: string;
          payment_date?: string;
        };
        Update: Partial<
          Omit<PaymentRecord, "id" | "establishment_id" | "order_id" | "recorded_by" | "created_at" | "updated_at">
        >;
        Relationships: [];
      };
      expenses: {
        Row: ExpenseRecord;
        Insert: Omit<ExpenseRecord, "id" | "recorded_by" | "expense_date" | "created_at" | "updated_at"> & {
          recorded_by?: string;
          expense_date?: string;
        };
        Update: Partial<
          Omit<ExpenseRecord, "id" | "establishment_id" | "recorded_by" | "created_at" | "updated_at">
        >;
        Relationships: [];
      };
      production_tasks: {
        Row: ProductionTaskRecord;
        Insert: Omit<ProductionTaskRecord, "id" | "updated_at">;
        Update: Partial<Omit<ProductionTaskRecord, "id" | "establishment_id" | "updated_at">>;
        Relationships: [];
      };
      deliveries: {
        Row: DeliveryRecord;
        Insert: Omit<DeliveryRecord, "id" | "updated_at">;
        Update: Partial<Omit<DeliveryRecord, "id" | "establishment_id" | "updated_at">>;
        Relationships: [];
      };
    };
    Views: {
      inventory_alerts: {
        Row: InventoryAlertView;
        Relationships: [];
      };
      order_financial_summary: {
        Row: OrderFinancialSummaryView;
        Relationships: [];
      };
      monthly_financial_summary: {
        Row: MonthlyFinancialSummaryView;
        Relationships: [];
      };
    };
    Functions: {
      get_establishment_role: {
        Args: { target_establishment_id: string };
        Returns: EstablishmentRole | null;
      };
      is_establishment_member: {
        Args: { target_establishment_id: string };
        Returns: boolean;
      };
      has_establishment_role: {
        Args: { target_establishment_id: string; allowed_roles: string[] };
        Returns: boolean;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
