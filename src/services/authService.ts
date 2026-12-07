import type { Session, User } from "@supabase/supabase-js";
import { getSupabaseClient } from "../lib/supabase/client";

export type AuthActionResult = {
  user: User | null;
  session: Session | null;
  needsEmailConfirmation?: boolean;
  error?: string;
};

export type AuthUrlCallbackInfo = {
  errorMessage: string | null;
  isRecovery: boolean;
  shouldCleanUrl: boolean;
};

export function translateAuthError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("invalid login credentials")) {
    return "E-mail ou senha incorretos.";
  }
  if (lower.includes("email not confirmed")) {
    return "Seu e-mail ainda não foi confirmado. Verifique sua caixa de entrada.";
  }
  if (lower.includes("user already registered")) {
    return "Já existe uma conta cadastrada com este e-mail.";
  }
  if (lower.includes("password should be at least")) {
    return "A senha precisa ter pelo menos 6 caracteres.";
  }
  if (lower.includes("new password should be different")) {
    return "A nova senha deve ser diferente da senha atual.";
  }
  if (lower.includes("auth session missing")) {
    return "Sessão de recuperação expirada ou ausente. Solicite um novo link de redefinição de senha.";
  }
  if (
    lower.includes("otp_expired") ||
    lower.includes("email link is invalid or has expired") ||
    lower.includes("token has expired") ||
    lower.includes("expired")
  ) {
    return "Este link de verificação ou recuperação expirou ou já foi utilizado. Solicite um novo link.";
  }
  if (lower.includes("access_denied")) {
    return "Não foi possível validar o link de autenticação. Solicite um novo e-mail e tente novamente.";
  }
  if (lower.includes("unable to validate email address") || lower.includes("invalid email")) {
    return "Informe um endereço de e-mail válido.";
  }
  if (lower.includes("email rate limit exceeded") || lower.includes("over_email_send_rate_limit")) {
    return "Muitas tentativas em sequência. Aguarde alguns minutos antes de tentar novamente.";
  }
  return message;
}

export function parseAuthCallbackFromUrl(search: string, hash: string): AuthUrlCallbackInfo {
  const cleanSearch = search.startsWith("?") ? search.slice(1) : search;
  const cleanHash = hash.startsWith("#") ? hash.slice(1) : hash;

  const searchParams = new URLSearchParams(cleanSearch);
  const hashParams = new URLSearchParams(cleanHash);

  const errorCode = hashParams.get("error_code") || searchParams.get("error_code");
  const errorDesc = hashParams.get("error_description") || searchParams.get("error_description");
  const errorParam = hashParams.get("error") || searchParams.get("error");
  const typeParam = hashParams.get("type") || searchParams.get("type");

  const rawError = [errorCode, errorDesc, errorParam].filter(Boolean).join(" ").trim();
  const errorMessage = rawError ? translateAuthError(rawError) : null;
  const isRecovery = typeParam === "recovery";
  const shouldCleanUrl = Boolean(errorMessage);

  return {
    errorMessage,
    isRecovery,
    shouldCleanUrl
  };
}

export async function signInWithEmail(email: string, password: string): Promise<AuthActionResult> {
  const client = getSupabaseClient();
  if (!client) {
    return { user: null, session: null, error: "Supabase não configurado neste ambiente." };
  }

  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password
  });

  if (error) {
    return { user: null, session: null, error: translateAuthError(error.message) };
  }

  return {
    user: data.user ?? null,
    session: data.session ?? null
  };
}

export async function signUpWithEmail(
  email: string,
  password: string,
  shopName?: string
): Promise<AuthActionResult> {
  const client = getSupabaseClient();
  if (!client) {
    return { user: null, session: null, error: "Supabase não configurado neste ambiente." };
  }

  const cleanShop = shopName?.trim();
  const redirectOrigin = typeof window !== "undefined" ? window.location.origin : undefined;

  const options: {
    data?: { shop_name: string };
    emailRedirectTo?: string;
  } = {};
  if (cleanShop) {
    options.data = { shop_name: cleanShop };
  }
  if (redirectOrigin) {
    options.emailRedirectTo = redirectOrigin;
  }

  const { data, error } = await client.auth.signUp({
    email: email.trim(),
    password,
    options: Object.keys(options).length > 0 ? options : undefined
  });

  if (error) {
    return { user: null, session: null, error: translateAuthError(error.message) };
  }

  return {
    user: data.user ?? null,
    session: data.session ?? null,
    needsEmailConfirmation: !data.session
  };
}

export async function sendPasswordReset(email: string): Promise<{ error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { error: "Supabase não configurado neste ambiente." };
  }

  const { error } = await client.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: typeof window !== "undefined" ? window.location.origin : undefined
  });

  if (error) {
    return { error: translateAuthError(error.message) };
  }
  return {};
}

export async function updateUserPassword(newPassword: string): Promise<{ error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { error: "Supabase não configurado neste ambiente." };
  }

  const { error } = await client.auth.updateUser({ password: newPassword });
  if (error) {
    return { error: translateAuthError(error.message) };
  }
  return {};
}

export async function signOutUser(): Promise<{ error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { error: "Supabase não configurado neste ambiente." };
  }

  const { error } = await client.auth.signOut();
  if (error) {
    return { error: translateAuthError(error.message) };
  }
  return {};
}
