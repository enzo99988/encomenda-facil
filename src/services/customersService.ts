import type { CustomerRecord } from "../types/database";
import { formatSupabaseError, requireSupabaseClient, type ServiceResult } from "./serviceUtils";

export async function listCustomers(establishmentId: string): Promise<ServiceResult<CustomerRecord[]>> {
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
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const sinceDefault = new Date().toLocaleDateString("pt-BR", {
    month: "short",
    year: "numeric"
  });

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
