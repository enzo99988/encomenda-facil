import type {
  EstablishmentRole,
  ExpenseRecord,
  MonthlyFinancialSummaryView,
  OrderFinancialSummaryView,
  PaymentMethod,
  PaymentRecord,
  PaymentStatus
} from "../types/database";
import { formatSupabaseError, requireSupabaseClient, type ServiceResult } from "./serviceUtils";

export async function listPayments(
  establishmentId: string,
  orderId?: string
): Promise<ServiceResult<PaymentRecord[]>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: [], error: clientError };
  }

  let query = client
    .from("payments")
    .select("*")
    .eq("establishment_id", establishmentId)
    .order("payment_date", { ascending: false });

  if (orderId) {
    query = query.eq("order_id", orderId);
  }

  const { data, error } = await query;
  if (error) {
    return { data: [], error: formatSupabaseError(error) };
  }
  return { data: data ?? [] };
}

export async function createPayment(
  establishmentId: string,
  userId: string,
  payload: {
    order_id: string;
    amount: number;
    payment_method: PaymentMethod;
    payment_date?: string;
    status?: PaymentStatus;
    notes?: string | null;
  },
  role?: EstablishmentRole | null
): Promise<ServiceResult<PaymentRecord | null>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  // Consistente com validate_payment_consistency() e payments_isolation_insert: staff só insere com status 'Pago'
  const effectiveStatus: PaymentStatus =
    role === "staff" ? "Pago" : payload.status ?? "Pago";

  const { data, error } = await client
    .from("payments")
    .insert({
      establishment_id: establishmentId,
      order_id: payload.order_id,
      amount: Math.max(0.01, Number(payload.amount) || 0),
      payment_method: payload.payment_method,
      payment_date: payload.payment_date ?? new Date().toISOString(),
      status: effectiveStatus,
      notes: payload.notes?.trim() || null,
      recorded_by: userId
    })
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }
  return { data };
}

export async function updatePaymentStatus(
  establishmentId: string,
  paymentId: string,
  status: PaymentStatus
): Promise<ServiceResult<PaymentRecord | null>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("payments")
    .update({ status })
    .eq("establishment_id", establishmentId)
    .eq("id", paymentId)
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }
  return { data };
}

export async function deletePayment(
  establishmentId: string,
  paymentId: string
): Promise<ServiceResult<boolean>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: false, error: clientError };
  }

  const { error } = await client
    .from("payments")
    .delete()
    .eq("establishment_id", establishmentId)
    .eq("id", paymentId);

  if (error) {
    return { data: false, error: formatSupabaseError(error) };
  }
  return { data: true };
}

export async function listExpenses(establishmentId: string): Promise<ServiceResult<ExpenseRecord[]>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: [], error: clientError };
  }

  const { data, error } = await client
    .from("expenses")
    .select("*")
    .eq("establishment_id", establishmentId)
    .order("expense_date", { ascending: false });

  if (error) {
    return { data: [], error: formatSupabaseError(error) };
  }
  return { data: data ?? [] };
}

export async function createExpense(
  establishmentId: string,
  userId: string,
  payload: {
    description: string;
    category: string;
    amount: number;
    expense_date: string;
    payment_method?: string | null;
    notes?: string | null;
  }
): Promise<ServiceResult<ExpenseRecord | null>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("expenses")
    .insert({
      establishment_id: establishmentId,
      description: payload.description.trim(),
      category: payload.category.trim(),
      amount: Math.max(0.01, Number(payload.amount) || 0),
      expense_date: payload.expense_date,
      payment_method: payload.payment_method?.trim() || null,
      notes: payload.notes?.trim() || null,
      recorded_by: userId
    })
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }
  return { data };
}

export async function updateExpense(
  establishmentId: string,
  expenseId: string,
  payload: {
    description: string;
    category: string;
    amount: number;
    expense_date: string;
    payment_method?: string | null;
    notes?: string | null;
  }
): Promise<ServiceResult<ExpenseRecord | null>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("expenses")
    .update({
      description: payload.description.trim(),
      category: payload.category.trim(),
      amount: Math.max(0.01, Number(payload.amount) || 0),
      expense_date: payload.expense_date,
      payment_method: payload.payment_method?.trim() || null,
      notes: payload.notes?.trim() || null
    })
    .eq("establishment_id", establishmentId)
    .eq("id", expenseId)
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }
  return { data };
}

export async function deleteExpense(
  establishmentId: string,
  expenseId: string
): Promise<ServiceResult<boolean>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: false, error: clientError };
  }

  const { error } = await client
    .from("expenses")
    .delete()
    .eq("establishment_id", establishmentId)
    .eq("id", expenseId);

  if (error) {
    return { data: false, error: formatSupabaseError(error) };
  }
  return { data: true };
}

export async function listOrderFinancialSummaries(
  establishmentId: string
): Promise<ServiceResult<OrderFinancialSummaryView[]>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: [], error: clientError };
  }

  const { data, error } = await client
    .from("order_financial_summary")
    .select("*")
    .eq("establishment_id", establishmentId)
    .order("delivery_date", { ascending: false });

  if (error) {
    return { data: [], error: formatSupabaseError(error) };
  }
  return { data: data ?? [] };
}

export async function listMonthlyFinancialSummaries(
  establishmentId: string
): Promise<ServiceResult<MonthlyFinancialSummaryView[]>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: [], error: clientError };
  }

  const { data, error } = await client
    .from("monthly_financial_summary")
    .select("*")
    .eq("establishment_id", establishmentId)
    .order("period_month", { ascending: false });

  if (error) {
    return { data: [], error: formatSupabaseError(error) };
  }
  return { data: data ?? [] };
}
