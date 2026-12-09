import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../types/database";

const envRecord = (import.meta as { env?: Record<string, string | undefined> }).env;
const procEnv = typeof process !== "undefined" ? process.env : undefined;

const rawSupabaseUrl = (envRecord?.VITE_SUPABASE_URL ?? procEnv?.VITE_SUPABASE_URL ?? "").trim();
const supabaseUrl = rawSupabaseUrl.replace(/\/+$/, "");
const supabaseAnonKey = (envRecord?.VITE_SUPABASE_ANON_KEY ?? procEnv?.VITE_SUPABASE_ANON_KEY ?? "").trim();

export const AUTH_REQUEST_TIMEOUT_MS = 15000;

/**
 * Indica se as variáveis públicas do Supabase já foram preenchidas.
 */
export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

let cachedClient: SupabaseClient<Database> | null = null;
let testClientOverride: SupabaseClient<Database> | null | undefined = undefined;

/**
 * Apenas para suíte de testes automatizados (node:test).
 */
export function setSupabaseClientForTest(client: SupabaseClient<Database> | null | undefined) {
  testClientOverride = client;
}

/**
 * Fetch com timeout de segurança (15s) para impedir carregamento infinito
 * em falhas de DNS, rede ou servidor inacessível.
 */
export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  if (typeof fetch !== "function") {
    throw new Error("API fetch indisponível neste ambiente.");
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort(new Error("Tempo limite de conexão com o Supabase excedido (timeout)."));
  }, AUTH_REQUEST_TIMEOUT_MS);

  const externalSignal = init?.signal;
  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timeoutId);
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

/**
 * Inicialização centralizada e preguiçosa do cliente Supabase no navegador.
 * Utiliza exclusivamente a chave pública (anon/publishable key). Nunca expor service_role no front-end.
 */
export function getSupabaseClient(): SupabaseClient<Database> | null {
  if (testClientOverride !== undefined) {
    return testClientOverride;
  }
  if (!isSupabaseConfigured) {
    return null;
  }
  if (!cachedClient) {
    cachedClient = createClient<Database>(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true
      },
      global: {
        fetch: fetchWithTimeout
      }
    });
  }
  return cachedClient;
}

export const supabase = getSupabaseClient();
