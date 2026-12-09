import type { CustomerRecord } from "../types/database";
import { isLocalDataMode } from "../lib/dataMode";
import {
  enqueueLocalRead,
  enqueueLocalWrite,
  generateLocalUuid,
  nowIso
} from "../lib/local/localStore";
import { formatSupabaseError, requireSupabaseClient, type ServiceResult } from "./serviceUtils";

export async function listCustomers(establishmentId: string): Promise<ServiceResult<CustomerRecord[]>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalRead(db =>
        db.customers
          .filter(c => c.establishment_id === establishmentId)
          .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
      );
      return { data };
    } catch (err) {
      return {
        data: [],
        error: err instanceof Error ? err.message : "Erro ao carregar clientes."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: [], error: clientError };
  }

  const { data, error } = await client
    .from("customers")
    .select("*")
    .eq("establishment_id", establishmentId)
    .order("name", { ascending: true });

  if (error) {
    return { data: [], error: formatSupabaseError(error) };
  }
  return { data: data ?? [] };
}

export async function createCustomer(
  establishmentId: string,
  payload: {
    name: string;
    initials: string;
    phone?: string | null;
    email?: string | null;
    since_label?: string | null;
  }
): Promise<ServiceResult<CustomerRecord | null>> {
  const sinceDefault = new Date().toLocaleDateString("pt-BR", {
    month: "short",
    year: "numeric"
  });

  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const ts = nowIso();
        const customer: CustomerRecord = {
          id: generateLocalUuid(),
          establishment_id: establishmentId,
          name: payload.name.trim(),
          initials: payload.initials.trim().toUpperCase() || "CL",
          phone: payload.phone?.trim() || null,
          email: payload.email?.trim() || null,
          total_orders: 0,
          total_spent: 0,
          since_label: payload.since_label?.trim() || `Cliente desde ${sinceDefault}`,
          created_at: ts,
          updated_at: ts
        };
        db.customers.push(customer);
        return customer;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao cadastrar cliente."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("customers")
    .insert({
      establishment_id: establishmentId,
      name: payload.name.trim(),
      initials: payload.initials.trim().toUpperCase() || "CL",
      phone: payload.phone?.trim() || null,
      email: payload.email?.trim() || null,
      since_label: payload.since_label?.trim() || `Cliente desde ${sinceDefault}`
    })
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }
  return { data };
}

export async function updateCustomer(
  establishmentId: string,
  customerId: string,
  payload: {
    name: string;
    initials: string;
    phone?: string | null;
    email?: string | null;
    since_label?: string | null;
  }
): Promise<ServiceResult<CustomerRecord | null>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const customer = db.customers.find(
          c => c.establishment_id === establishmentId && c.id === customerId
        );
        if (!customer) {
          throw new Error("Cliente não encontrado neste estabelecimento.");
        }
        customer.name = payload.name.trim();
        customer.initials = payload.initials.trim().toUpperCase() || "CL";
        customer.phone = payload.phone?.trim() || null;
        customer.email = payload.email?.trim() || null;
        customer.since_label = payload.since_label?.trim() || null;
        customer.updated_at = nowIso();
        return customer;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao atualizar cliente."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("customers")
    .update({
      name: payload.name.trim(),
      initials: payload.initials.trim().toUpperCase() || "CL",
      phone: payload.phone?.trim() || null,
      email: payload.email?.trim() || null,
      since_label: payload.since_label?.trim() || null
    })
    .eq("establishment_id", establishmentId)
    .eq("id", customerId)
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }
  return { data };
}

export async function deleteCustomer(
  establishmentId: string,
  customerId: string
): Promise<ServiceResult<boolean>> {
  if (isLocalDataMode()) {
    try {
      await enqueueLocalWrite(db => {
        const idx = db.customers.findIndex(
          c => c.establishment_id === establishmentId && c.id === customerId
        );
        if (idx < 0) {
          throw new Error("Cliente não encontrado neste estabelecimento.");
        }
        db.customers.splice(idx, 1);
        for (const order of db.orders) {
          if (order.establishment_id === establishmentId && order.customer_id === customerId) {
            order.customer_id = null;
          }
        }
      });
      return { data: true };
    } catch (err) {
      return {
        data: false,
        error: err instanceof Error ? err.message : "Erro ao excluir cliente."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: false, error: clientError };
  }

  const { error } = await client
    .from("customers")
    .delete()
    .eq("establishment_id", establishmentId)
    .eq("id", customerId);

  if (error) {
    return { data: false, error: formatSupabaseError(error) };
  }
  return { data: true };
}
