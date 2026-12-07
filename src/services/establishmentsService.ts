import type {
  Establishment,
  EstablishmentMemberRecord,
  EstablishmentRole,
  EstablishmentSettingsRecord
} from "../types/database";
import {
  formatSupabaseError,
  isMissingTableError,
  requireSupabaseClient,
  type ServiceResult
} from "./serviceUtils";

function makeSlug(name: string, userId: string): string {
  const base = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  return `${base || "confeitaria"}-${userId.slice(0, 8)}-${Date.now().toString(36).slice(-4)}`;
}

export async function listUserEstablishments(): Promise<ServiceResult<Establishment[]>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: [], error: clientError };
  }

  const { data, error } = await client
    .from("establishments")
    .select("*")
    .order("created_at", { ascending: true });

  if (error) {
    return {
      data: [],
      error: formatSupabaseError(error),
      schemaMissing: isMissingTableError(error)
    };
  }

  return { data: data ?? [] };
}

export async function getEstablishmentRole(
  establishmentId: string
): Promise<ServiceResult<EstablishmentRole | null>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client.rpc("get_establishment_role", {
    target_establishment_id: establishmentId
  });

  if (error) {
    return {
      data: null,
      error: formatSupabaseError(error),
      schemaMissing: isMissingTableError(error)
    };
  }

  return { data: data ?? null };
}

export async function ensureUserEstablishment(
  userId: string,
  defaultName = "Encomenda Fácil"
): Promise<ServiceResult<Establishment | null>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data: existing, error: listError } = await client
    .from("establishments")
    .select("*")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (listError) {
    return {
      data: null,
      error: formatSupabaseError(listError),
      schemaMissing: isMissingTableError(listError)
    };
  }

  if (existing) {
    return { data: existing };
  }

  const cleanName = defaultName.trim() || "Encomenda Fácil";
  const { data: created, error: createError } = await client
    .from("establishments")
    .insert({
      name: cleanName,
      slug: makeSlug(cleanName, userId),
      owner_id: userId
    })
    .select("*")
    .single();

  if (createError) {
    return {
      data: null,
      error: formatSupabaseError(createError),
      schemaMissing: isMissingTableError(createError)
    };
  }

  await client
    .from("establishment_settings")
    .upsert(
      {
        establishment_id: created.id,
        shop_name: cleanName,
        whatsapp: null,
        email: null,
        seasonal_decor_enabled: true
      },
      { onConflict: "establishment_id" }
    );

  return { data: created };
}

export async function createEstablishment(
  userId: string,
  name: string
): Promise<ServiceResult<Establishment | null>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const cleanName = name.trim() || "Minha Confeitaria";
  const { data, error } = await client
    .from("establishments")
    .insert({
      name: cleanName,
      slug: makeSlug(cleanName, userId),
      owner_id: userId
    })
    .select("*")
    .single();

  if (error) {
    return {
      data: null,
      error: formatSupabaseError(error),
      schemaMissing: isMissingTableError(error)
    };
  }

  await client.from("establishment_settings").upsert(
    {
      establishment_id: data.id,
      shop_name: cleanName,
      whatsapp: null,
      email: null,
      seasonal_decor_enabled: true
    },
    { onConflict: "establishment_id" }
  );

  return { data };
}

export async function getEstablishmentSettings(
  establishmentId: string
): Promise<ServiceResult<EstablishmentSettingsRecord | null>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("establishment_settings")
    .select("*")
    .eq("establishment_id", establishmentId)
    .maybeSingle();

  if (error) {
    return {
      data: null,
      error: formatSupabaseError(error),
      schemaMissing: isMissingTableError(error)
    };
  }

  return { data };
}

export async function saveEstablishmentSettings(
  establishmentId: string,
  input: {
    shop_name: string;
    whatsapp?: string | null;
    email?: string | null;
    seasonal_decor_enabled?: boolean;
  },
  role?: EstablishmentRole | null
): Promise<ServiceResult<EstablishmentSettingsRecord | null>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const normalizedName = input.shop_name.trim() || "Encomenda Fácil";
  const { data, error } = await client
    .from("establishment_settings")
    .upsert(
      {
        establishment_id: establishmentId,
        shop_name: normalizedName,
        whatsapp: input.whatsapp?.trim() || null,
        email: input.email?.trim() || null,
        seasonal_decor_enabled: input.seasonal_decor_enabled ?? true
      },
      { onConflict: "establishment_id" }
    )
    .select("*")
    .single();

  if (error) {
    return {
      data: null,
      error: formatSupabaseError(error),
      schemaMissing: isMissingTableError(error)
    };
  }

  // Pela RLS, apenas owner pode atualizar a tabela establishments
  if (role === "owner") {
    await client
      .from("establishments")
      .update({ name: normalizedName })
      .eq("id", establishmentId);
  }

  return { data };
}

export async function listEstablishmentMembers(
  establishmentId: string
): Promise<ServiceResult<EstablishmentMemberRecord[]>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: [], error: clientError };
  }

  const { data, error } = await client
    .from("establishment_members")
    .select("*")
    .eq("establishment_id", establishmentId)
    .order("created_at", { ascending: true });

  if (error) {
    return {
      data: [],
      error: formatSupabaseError(error),
      schemaMissing: isMissingTableError(error)
    };
  }

  return { data: data ?? [] };
}

export async function addEstablishmentMember(
  establishmentId: string,
  userId: string,
  role: "manager" | "staff"
): Promise<ServiceResult<EstablishmentMemberRecord | null>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("establishment_members")
    .insert({
      establishment_id: establishmentId,
      user_id: userId.trim(),
      role
    })
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }

  return { data };
}

export async function updateEstablishmentMemberRole(
  establishmentId: string,
  memberId: string,
  role: "manager" | "staff"
): Promise<ServiceResult<EstablishmentMemberRecord | null>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data, error } = await client
    .from("establishment_members")
    .update({ role })
    .eq("establishment_id", establishmentId)
    .eq("id", memberId)
    .select("*")
    .single();

  if (error) {
    return { data: null, error: formatSupabaseError(error) };
  }

  return { data };
}

export async function removeEstablishmentMember(
  establishmentId: string,
  memberId: string
): Promise<ServiceResult<boolean>> {
  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: false, error: clientError };
  }

  const { error } = await client
    .from("establishment_members")
    .delete()
    .eq("establishment_id", establishmentId)
    .eq("id", memberId);

  if (error) {
    return { data: false, error: formatSupabaseError(error) };
  }

  return { data: true };
}
