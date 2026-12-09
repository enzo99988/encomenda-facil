import type {
  ExpenseRecord,
  MonthlyFinancialSummaryView,
  OrderFinancialSummaryView,
  PaymentMethod,
  PaymentRecord,
  PaymentStatus
} from "../types/database";
import { isLocalDataMode } from "../lib/dataMode";
import {
  buildMonthlyFinancialSummaries,
  buildOrderFinancialSummaries,
  enqueueLocalRead,
  enqueueLocalWrite,
  generateLocalUuid,
  nowIso,
  recalculateOrderTotals,
  roundMoney
} from "../lib/local/localStore";
import { formatSupabaseError, requireSupabaseClient, type ServiceResult } from "./serviceUtils";

export async function listPayments(
  establishmentId: string,
  orderId?: string
): Promise<ServiceResult<PaymentRecord[]>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalRead(db =>
        db.payments
          .filter(
            p => p.establishment_id === establishmentId && (!orderId || p.order_id === orderId)
          )
          .sort((a, b) => b.payment_date.localeCompare(a.payment_date))
      );
      return { data };
    } catch (err) {
      return {
        data: [],
        error: err instanceof Error ? err.message : "Erro ao carregar pagamentos."
      };
    }
  }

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
  }
): Promise<ServiceResult<PaymentRecord | null>> {
  const effectiveStatus: PaymentStatus = payload.status ?? "Pago";

  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const order = db.orders.find(
          o => o.establishment_id === establishmentId && o.id === payload.order_id
        );
        if (!order) {
          throw new Error("Pedido não encontrado neste estabelecimento.");
        }
        const cleanAmount = roundMoney(Math.max(0.01, Number(payload.amount) || 0));
        if (effectiveStatus === "Pago") {
          const alreadyPaid = db.payments
            .filter(p => p.order_id === order.id && p.status === "Pago")
            .reduce((sum, p) => sum + Number(p.amount), 0);
          if (alreadyPaid + cleanAmount > Number(order.amount) + 0.001) {
            throw new Error("O valor pago excede o total pendente deste pedido.");
          }
        }

        const ts = nowIso();
        const payment: PaymentRecord = {
          id: generateLocalUuid(),
          establishment_id: establishmentId,
          order_id: payload.order_id,
          amount: cleanAmount,
          payment_method: payload.payment_method,
          payment_date: payload.payment_date ?? ts,
          status: effectiveStatus,
          notes: payload.notes?.trim() || null,
          recorded_by: userId,
          created_at: ts,
          updated_at: ts
        };
        db.payments.push(payment);
        recalculateOrderTotals(db, order.id);
        return payment;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao registrar pagamento."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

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
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const payment = db.payments.find(
          p => p.establishment_id === establishmentId && p.id === paymentId
        );
        if (!payment) {
          throw new Error("Pagamento não encontrado.");
        }
        const order = db.orders.find(
          o => o.establishment_id === establishmentId && o.id === payment.order_id
        );
        if (order && status === "Pago" && payment.status !== "Pago") {
          const otherPaid = db.payments
            .filter(p => p.order_id === order.id && p.id !== payment.id && p.status === "Pago")
            .reduce((sum, p) => sum + Number(p.amount), 0);
          if (otherPaid + Number(payment.amount) > Number(order.amount) + 0.001) {
            throw new Error("Confirmar este pagamento excederia o valor total do pedido.");
          }
        }
        payment.status = status;
        payment.updated_at = nowIso();
        recalculateOrderTotals(db, payment.order_id);
        return payment;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao atualizar status do pagamento."
      };
    }
  }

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
  if (isLocalDataMode()) {
    try {
      await enqueueLocalWrite(db => {
        const idx = db.payments.findIndex(
          p => p.establishment_id === establishmentId && p.id === paymentId
        );
        if (idx < 0) {
          throw new Error("Pagamento não encontrado.");
        }
        const orderId = db.payments[idx].order_id;
        db.payments.splice(idx, 1);
        recalculateOrderTotals(db, orderId);
      });
      return { data: true };
    } catch (err) {
      return {
        data: false,
        error: err instanceof Error ? err.message : "Erro ao excluir pagamento."
      };
    }
  }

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
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalRead(db =>
        db.expenses
          .filter(e => e.establishment_id === establishmentId)
          .sort((a, b) => b.expense_date.localeCompare(a.expense_date))
      );
      return { data };
    } catch (err) {
      return {
        data: [],
        error: err instanceof Error ? err.message : "Erro ao listar despesas."
      };
    }
  }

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
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const ts = nowIso();
        const expense: ExpenseRecord = {
          id: generateLocalUuid(),
          establishment_id: establishmentId,
          description: payload.description.trim(),
          category: payload.category.trim(),
          amount: roundMoney(Math.max(0.01, Number(payload.amount) || 0)),
          expense_date: payload.expense_date,
          payment_method: payload.payment_method?.trim() || null,
          notes: payload.notes?.trim() || null,
          recorded_by: userId,
          created_at: ts,
          updated_at: ts
        };
        db.expenses.push(expense);
        return expense;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao registrar despesa."
      };
    }
  }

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
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const expense = db.expenses.find(
          e => e.establishment_id === establishmentId && e.id === expenseId
        );
        if (!expense) {
          throw new Error("Despesa não encontrada.");
        }
        expense.description = payload.description.trim();
        expense.category = payload.category.trim();
        expense.amount = roundMoney(Math.max(0.01, Number(payload.amount) || 0));
        expense.expense_date = payload.expense_date;
        expense.payment_method = payload.payment_method?.trim() || null;
        expense.notes = payload.notes?.trim() || null;
        expense.updated_at = nowIso();
        return expense;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao atualizar despesa."
      };
    }
  }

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
  if (isLocalDataMode()) {
    try {
      await enqueueLocalWrite(db => {
        const idx = db.expenses.findIndex(
          e => e.establishment_id === establishmentId && e.id === expenseId
        );
        if (idx < 0) {
          throw new Error("Despesa não encontrada.");
        }
        db.expenses.splice(idx, 1);
      });
      return { data: true };
    } catch (err) {
      return {
        data: false,
        error: err instanceof Error ? err.message : "Erro ao excluir despesa."
      };
    }
  }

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
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalRead(db =>
        buildOrderFinancialSummaries(db, establishmentId)
      );
      return { data };
    } catch (err) {
      return {
        data: [],
        error: err instanceof Error ? err.message : "Erro ao calcular resumo por pedido."
      };
    }
  }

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
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalRead(db =>
        buildMonthlyFinancialSummaries(db, establishmentId)
      );
      return { data };
    } catch (err) {
      return {
        data: [],
        error: err instanceof Error ? err.message : "Erro ao calcular resumo mensal."
      };
    }
  }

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
