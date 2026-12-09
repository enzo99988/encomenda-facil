import type { Establishment, EstablishmentSettingsRecord } from "../types/database";
import { DEFAULT_LOCAL_ACCOUNT_ID, isLocalDataMode } from "../lib/dataMode";
import {
  enqueueLocalRead,
  enqueueLocalWrite,
  ensureDefaultLocalEstablishmentRecord,
  generateLocalUuid,
  nowIso
} from "../lib/local/localStore";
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
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalRead(db =>
        [...db.establishments].sort((a, b) => a.created_at.localeCompare(b.created_at))
      );
      return { data };
    } catch (err) {
      return {
        data: [],
        error: err instanceof Error ? err.message : "Erro ao carregar estabelecimentos locais."
      };
    }
  }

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

export async function ensureUserEstablishment(
  userId = DEFAULT_LOCAL_ACCOUNT_ID,
  defaultName = "Encomenda Fácil"
): Promise<ServiceResult<Establishment | null>> {
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db =>
        ensureDefaultLocalEstablishmentRecord(db, userId, defaultName)
      );
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao inicializar o estabelecimento local."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

  const { data: ownedStore, error: listError } = await client
    .from("establishments")
    .select("*")
    .eq("owner_id", userId)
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

  if (ownedStore) {
    return { data: ownedStore };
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
  const cleanName = name.trim() || "Minha Confeitaria";

  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const ts = nowIso();
        const created: Establishment = {
          id: generateLocalUuid(),
          name: cleanName,
          slug: makeSlug(cleanName, userId || DEFAULT_LOCAL_ACCOUNT_ID),
          owner_id: userId || DEFAULT_LOCAL_ACCOUNT_ID,
          created_at: ts,
          updated_at: ts
        };
        db.establishments.push(created);
        db.establishment_settings.push({
          id: generateLocalUuid(),
          establishment_id: created.id,
          shop_name: cleanName,
          whatsapp: null,
          email: null,
          seasonal_decor_enabled: true,
          updated_at: ts
        });
        return created;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Não foi possível criar o estabelecimento."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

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
  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalRead(
        db => db.establishment_settings.find(s => s.establishment_id === establishmentId) ?? null
      );
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao carregar configurações."
      };
    }
  }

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
  }
): Promise<ServiceResult<EstablishmentSettingsRecord | null>> {
  const normalizedName = input.shop_name.trim() || "Encomenda Fácil";

  if (isLocalDataMode()) {
    try {
      const data = await enqueueLocalWrite(db => {
        const est = db.establishments.find(e => e.id === establishmentId);
        if (!est) {
          throw new Error("Estabelecimento não encontrado.");
        }
        const ts = nowIso();
        est.name = normalizedName;
        est.updated_at = ts;

        let settings = db.establishment_settings.find(s => s.establishment_id === establishmentId);
        if (!settings) {
          settings = {
            id: generateLocalUuid(),
            establishment_id: establishmentId,
            shop_name: normalizedName,
            whatsapp: input.whatsapp?.trim() || null,
            email: input.email?.trim() || null,
            seasonal_decor_enabled: input.seasonal_decor_enabled ?? true,
            updated_at: ts
          };
          db.establishment_settings.push(settings);
        } else {
          settings.shop_name = normalizedName;
          settings.whatsapp = input.whatsapp?.trim() || null;
          settings.email = input.email?.trim() || null;
          settings.seasonal_decor_enabled = input.seasonal_decor_enabled ?? true;
          settings.updated_at = ts;
        }
        return settings;
      });
      return { data };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : "Erro ao salvar configurações locais."
      };
    }
  }

  const { client, error: clientError } = requireSupabaseClient();
  if (!client) {
    return { data: null, error: clientError };
  }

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

  await client
    .from("establishments")
    .update({ name: normalizedName })
    .eq("id", establishmentId);

  return { data };
}
