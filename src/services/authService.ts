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

function logAuthDevError(context: string, err: unknown): void {
  const isDev = Boolean((import.meta as { env?: Record<string, unknown> }).env?.DEV);
  if (!isDev) return;
  const safeMsg = err instanceof Error ? err.message : typeof err === "string" ? err : "Erro desconhecido";
  console.warn(`[SupabaseAuth:${context}]`, safeMsg);
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "object" && err !== null && "message" in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim()) return msg;
  }
  if (typeof err === "string" && err.trim()) return err;
  return fallback;
}

export function translateAuthError(message: string): string {
  const lower = message.toLowerCase();
  if (
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("aborterror") ||
    lower.includes("signal is aborted") ||
    lower.includes("tempo limite")
  ) {
    return "O servidor de autenticação demorou para responder. Verifique sua conexão e tente novamente.";
  }
  if (
    lower.includes("failed to fetch") ||
    lower.includes("fetch failed") ||
    lower.includes("networkerror") ||
    lower.includes("network request failed") ||
    lower.includes("load failed") ||
    lower.includes("enotfound") ||
    lower.includes("econnrefused") ||
    lower.includes("err_name_not_resolved")
  ) {
    return "Não foi possível conectar ao servidor do Supabase. Verifique sua conexão e as variáveis do projeto.";
  }
  if (lower.includes("invalid login credentials")) {
    return "E-mail ou senha incorretos.";
  }
  if (lower.includes("email not confirmed")) {
    return "Seu e-mail ainda não foi confirmado. Verifique sua caixa de entrada.";
  }
  if (lower.includes("user already registered")) {
    return "Já existe uma conta cadastrada com este e-mail.";
  }
  if (lower.includes("signup is disabled") || lower.includes("signups not allowed") || lower.includes("signup_disabled")) {
    return "O cadastro de novas contas está desativado nas configurações do Supabase.";
  }
  if (lower.includes("email logins are disabled") || lower.includes("email_provider_disabled")) {
    return "O login com e-mail e senha está desativado nas configurações do Supabase.";
  }
  if (lower.includes("password should be at least")) {
    return "A senha precisa ter pelo menos 6 caracteres.";
  }
  if (lower.includes("weak_password") || lower.includes("weak password")) {
    return "A senha informada é muito fraca. Escolha uma senha mais segura.";
  }
  if (lower.includes("new password should be different")) {
    return "A nova senha deve ser diferente da senha atual.";
  }
  if (lower.includes("auth session missing")) {
    return "Sessão de recuperação expirada ou ausente. Solicite um novo link de redefinição de senha.";
  }
  if (
    lower.includes("jwt expired") ||
    lower.includes("invalid jwt") ||
    lower.includes("bad_jwt") ||
    lower.includes("refresh_token_not_found") ||
    lower.includes("refresh token not found") ||
    lower.includes("invalid refresh token") ||
    lower.includes("session_not_found") ||
    lower.includes("session expired")
  ) {
    return "Sua sessão expirou. Entre novamente para continuar.";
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

  try {
    const { data, error } = await client.auth.signInWithPassword({
      email: email.trim(),
      password
    });

    if (error) {
      logAuthDevError("signInWithEmail", error);
      return { user: null, session: null, error: translateAuthError(error.message) };
    }

    return {
      user: data.user ?? null,
      session: data.session ?? null
    };
  } catch (err) {
    logAuthDevError("signInWithEmail:catch", err);
    return {
      user: null,
      session: null,
      error: translateAuthError(extractErrorMessage(err, "Erro ao conectar para realizar login."))
    };
  }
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

  try {
    const { data, error } = await client.auth.signUp({
      email: email.trim(),
      password,
      options: Object.keys(options).length > 0 ? options : undefined
    });

    if (error) {
      logAuthDevError("signUpWithEmail", error);
      return { user: null, session: null, error: translateAuthError(error.message) };
    }

    return {
      user: data.user ?? null,
      session: data.session ?? null,
      needsEmailConfirmation: !data.session
    };
  } catch (err) {
    logAuthDevError("signUpWithEmail:catch", err);
    return {
      user: null,
      session: null,
      error: translateAuthError(extractErrorMessage(err, "Erro ao conectar para criar conta."))
    };
  }
}

export async function sendPasswordReset(email: string): Promise<{ error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { error: "Supabase não configurado neste ambiente." };
  }

  try {
    const { error } = await client.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: typeof window !== "undefined" ? window.location.origin : undefined
    });

    if (error) {
      logAuthDevError("sendPasswordReset", error);
      return { error: translateAuthError(error.message) };
    }
    return {};
  } catch (err) {
    logAuthDevError("sendPasswordReset:catch", err);
    return {
      error: translateAuthError(extractErrorMessage(err, "Erro ao enviar e-mail de recuperação."))
    };
  }
}

export async function updateUserPassword(newPassword: string): Promise<{ error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { error: "Supabase não configurado neste ambiente." };
  }

  try {
    const { error } = await client.auth.updateUser({ password: newPassword });
    if (error) {
      logAuthDevError("updateUserPassword", error);
      return { error: translateAuthError(error.message) };
    }
    return {};
  } catch (err) {
    logAuthDevError("updateUserPassword:catch", err);
    return {
      error: translateAuthError(extractErrorMessage(err, "Erro ao atualizar senha."))
    };
  }
}

export function isSessionExpiringSoon(
  session: Pick<Session, "expires_at"> | null | undefined,
  leewaySeconds = 60
): boolean {
  if (!session?.expires_at) return false;
  const nowSeconds = Math.floor(Date.now() / 1000);
  return session.expires_at <= nowSeconds + leewaySeconds;
}

export async function refreshActiveSession(): Promise<AuthActionResult> {
  const client = getSupabaseClient();
  if (!client) {
    return { user: null, session: null, error: "Supabase não configurado neste ambiente." };
  }

  try {
    const { data, error } = await client.auth.refreshSession();
    if (error || !data.session?.user) {
      if (error) logAuthDevError("refreshActiveSession", error);
      return {
        user: null,
        session: null,
        error: error
          ? translateAuthError(error.message)
          : "Sua sessão expirou. Entre novamente para continuar."
      };
    }

    return {
      user: data.session.user,
      session: data.session
    };
  } catch (err) {
    logAuthDevError("refreshActiveSession:catch", err);
    return {
      user: null,
      session: null,
      error: translateAuthError(extractErrorMessage(err, "Erro ao renovar sessão."))
    };
  }
}

export async function forceLocalSignOut(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  try {
    await client.auth.signOut({ scope: "local" });
  } catch {
    // Ignora falhas ao limpar sessão local expirada
  }
}

export async function signOutUser(): Promise<{ error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { error: "Supabase não configurado neste ambiente." };
  }

  try {
    const { error } = await client.auth.signOut();
    if (error) {
      logAuthDevError("signOutUser", error);
      try {
        await client.auth.signOut({ scope: "local" });
        return {};
      } catch {
        return { error: translateAuthError(error.message) };
      }
    }
    return {};
  } catch (err) {
    logAuthDevError("signOutUser:catch", err);
    await forceLocalSignOut();
    return {};
  }
}
