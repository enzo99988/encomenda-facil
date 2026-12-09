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
  status?: number;
  message?: string;
  details?: string;
  hint?: string;
} | null;

export const SESSION_EXPIRED_MESSAGE = "Sua sessão expirou. Entre novamente para continuar.";
export const PERMISSION_DENIED_MESSAGE =
  "Você não tem permissão para realizar esta operação neste estabelecimento.";

export function isAuthorizationError(error: SupabaseErrorLike | string | null | undefined): boolean {
  if (!error) return false;
  if (typeof error === "string") {
    const lower = error.toLowerCase();
    return (
      lower.includes("row-level security") ||
      lower.includes("permission denied") ||
      lower.includes("insufficient_privilege") ||
      lower.includes("não tem permissão") ||
      lower.includes("não possui acesso")
    );
  }

  if (error.code === "42501" || error.status === 403) {
    return true;
  }

  const msg = (error.message ?? "").toLowerCase();
  return (
    msg.includes("row-level security") ||
    msg.includes("permission denied") ||
    msg.includes("insufficient_privilege") ||
    msg.includes("não tem permissão") ||
    msg.includes("não possui acesso")
  );
}

export function isJwtExpiredError(error: SupabaseErrorLike | string | null | undefined): boolean {
  if (!error) return false;
  if (isAuthorizationError(error)) return false;

  if (typeof error === "string") {
    const lower = error.toLowerCase();
    return (
      lower.includes("jwt expired") ||
      lower.includes("invalid jwt") ||
      lower.includes("bad_jwt") ||
      lower.includes("jwt malformed") ||
      lower.includes("token is expired") ||
      lower.includes("expired jwt") ||
      lower.includes("sua sessão expirou")
    );
  }

  if (error.code === "PGRST301" || error.code === "PGRST303") {
    return true;
  }

  const msg = (error.message ?? "").toLowerCase();
  return (
    msg.includes("jwt expired") ||
    msg.includes("invalid jwt") ||
    msg.includes("bad_jwt") ||
    msg.includes("jwt malformed") ||
    msg.includes("token is expired") ||
    msg.includes("expired jwt") ||
    msg.includes("sua sessão expirou")
  );
}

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
  if (isJwtExpiredError(error)) {
    return SESSION_EXPIRED_MESSAGE;
  }
  if (isAuthorizationError(error)) {
    return PERMISSION_DENIED_MESSAGE;
  }
  const msg = error.message;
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
