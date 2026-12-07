import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../types/database";

const envRecord = (import.meta as { env?: Record<string, string | undefined> }).env;
const procEnv = typeof process !== "undefined" ? process.env : undefined;

const supabaseUrl = (envRecord?.VITE_SUPABASE_URL ?? procEnv?.VITE_SUPABASE_URL ?? "").trim();
const supabaseAnonKey = (envRecord?.VITE_SUPABASE_ANON_KEY ?? procEnv?.VITE_SUPABASE_ANON_KEY ?? "").trim();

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
 * Inicialização centralizada e preguiçosa do cliente Supabase no navegador.
 * Utiliza exclusivamente a chave pública (anon key). Nunca expor service_role no front-end.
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
      }
    });
  }
  return cachedClient;
}

export const supabase = getSupabaseClient();

