import { getSupabaseClient } from "../lib/supabase/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../types/database";

export type ServiceResult<T> = {
  data: T;
  error?: string;
  schemaMissing?: boolean;
};

type SupabaseErrorLike = {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
} | null;

export function isMissingTableError(error: SupabaseErrorLike): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    Boolean(error.message?.includes("Could not find the table"))
  );
}

export function formatSupabaseError(error: SupabaseErrorLike, fallback = "Não foi possível concluir a operação."): string {
  if (!error?.message) return fallback;
  const msg = error.message;
  if (msg.includes("row-level security")) {
    return "Você não tem permissão para realizar esta operação neste estabelecimento.";
  }
  if (msg.includes("duplicate key") || error.code === "23505") {
    return "Já existe um registro com este identificador.";
  }
  if (msg.includes("violates foreign key constraint") || error.code === "23503") {
    return "Este registro possui vínculos em pedidos ou pagamentos e não pode ser removido.";
  }
  return msg;
}

export function requireSupabaseClient():
  | { client: SupabaseClient<Database>; error?: undefined }
  | { client: null; error: string } {
  const client = getSupabaseClient();
  if (!client) {
    return {
      client: null,
      error: "Supabase não configurado neste ambiente. Verifique as variáveis VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY."
    };
  }
  return { client };
}
