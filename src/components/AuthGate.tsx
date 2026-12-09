import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { CakeSlice, KeyRound, LogIn, Mail, Sparkles, UserPlus } from "lucide-react";
import { getSupabaseClient, isSupabaseConfigured } from "../lib/supabase/client";
import {
  forceLocalSignOut,
  parseAuthCallbackFromUrl,
  sendPasswordReset,
  signInWithEmail,
  signOutUser,
  signUpWithEmail,
  translateAuthError,
  updateUserPassword
} from "../services/authService";

export type AuthViewMode = "login" | "signup" | "forgot" | "update-password";

export type AuthGateSessionProps = {
  userEmail: string | null;
  onSignOut: () => Promise<void>;
};

type AuthGateProps = {
  children: (auth: AuthGateSessionProps) => ReactNode;
};

export type AuthGateState = {
  session: Session | null;
  isRecovery: boolean;
};

/**
 * Resolve de forma previsível as transições de sessão disparadas pelo Supabase Auth.
 * Atualizações de token ou oscilações transitórias sem logout explícito não desmontam o app.
 */
export function resolveAuthStateTransition(
  current: AuthGateState,
  event: AuthChangeEvent,
  nextSession: Session | null
): AuthGateState {
  if (event === "PASSWORD_RECOVERY") {
    return {
      session: nextSession ?? current.session,
      isRecovery: true
    };
  }
  if (event === "SIGNED_OUT") {
    return {
      session: null,
      isRecovery: false
    };
  }
  if (event === "TOKEN_REFRESHED" || event === "INITIAL_SESSION") {
    return {
      session: nextSession ?? current.session,
      isRecovery: current.isRecovery
    };
  }
  return {
    session: nextSession ?? current.session,
    isRecovery: current.isRecovery
  };
}

export function AuthGate({ children }: AuthGateProps) {
  const [initialCallback] = useState(() =>
    typeof window !== "undefined"
      ? parseAuthCallbackFromUrl(window.location.search, window.location.hash)
      : { errorMessage: null, isRecovery: false, shouldCleanUrl: false }
  );

  const [checkingSession, setCheckingSession] = useState(() => Boolean(getSupabaseClient()));
  const [authState, setAuthState] = useState<AuthGateState>({
    session: null,
    isRecovery: initialCallback.isRecovery
  });

  const [mode, setMode] = useState<AuthViewMode>(
    initialCallback.isRecovery ? "update-password" : "login"
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [shopName, setShopName] = useState("");

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState(initialCallback.errorMessage ?? "");
  const [successMsg, setSuccessMsg] = useState("");

  useEffect(() => {
    let active = true;

    if (typeof window !== "undefined" && initialCallback.shouldCleanUrl) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    const client = getSupabaseClient();
    if (!client) {
      setCheckingSession(false);
      return;
    }

    const { data: authListener } = client.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      setAuthState(prev => resolveAuthStateTransition(prev, event, nextSession));
      if (event === "PASSWORD_RECOVERY") {
        setMode("update-password");
        setErrorMsg("");
      } else if (event === "SIGNED_OUT") {
        setMode("login");
      }
      setCheckingSession(false);
    });

    void client.auth
      .getSession()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setErrorMsg(prev => prev || translateAuthError(error.message));
          return;
        }
        if (data.session) {
          setAuthState(prev => ({ ...prev, session: data.session }));
        }
      })
      .catch(err => {
        if (!active) return;
        const msg = err instanceof Error ? err.message : "Erro ao verificar sessão.";
        setErrorMsg(prev => prev || translateAuthError(msg));
      })
      .finally(() => {
        if (active) {
          setCheckingSession(false);
        }
      });

    return () => {
      active = false;
      authListener.subscription.unsubscribe();
    };
  }, [initialCallback.shouldCleanUrl]);

  const switchMode = (nextMode: AuthViewMode) => {
    if (busy) return;
    setMode(nextMode);
    setErrorMsg("");
    setSuccessMsg("");
    setPassword("");
    setConfirmPassword("");
  };

  const handleLogin = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setErrorMsg("");
    setSuccessMsg("");

    if (!email.trim() || !password) {
      setErrorMsg("Informe seu e-mail e sua senha.");
      return;
    }

    setBusy(true);
    try {
      const res = await signInWithEmail(email, password);
      if (res.error) {
        setErrorMsg(res.error);
        return;
      }
      if (res.session) {
        setAuthState({ session: res.session, isRecovery: false });
        setPassword("");
        return;
      }
      setErrorMsg("Não foi possível iniciar a sessão. Verifique suas credenciais ou tente novamente.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro inesperado ao entrar.";
      setErrorMsg(translateAuthError(msg));
    } finally {
      setBusy(false);
    }
  };

  const handleSignup = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setErrorMsg("");
    setSuccessMsg("");

    if (!email.trim() || !password) {
      setErrorMsg("Informe seu e-mail e crie uma senha.");
      return;
    }
    if (password.length < 6) {
      setErrorMsg("A senha precisa ter pelo menos 6 caracteres.");
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg("As senhas digitadas não coincidem.");
      return;
    }

    setBusy(true);
    try {
      const res = await signUpWithEmail(email, password, shopName);
      if (res.error) {
        setErrorMsg(res.error);
        return;
      }
      if (res.session) {
        setAuthState({ session: res.session, isRecovery: false });
        setPassword("");
        setConfirmPassword("");
        return;
      }
      setMode("login");
      setPassword("");
      setConfirmPassword("");
      setSuccessMsg(
        res.needsEmailConfirmation
          ? "Conta criada! Enviamos um link de confirmação para o seu e-mail. Confirme para entrar."
          : "Conta criada com sucesso! Agora você já pode entrar."
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro inesperado ao criar conta.";
      setErrorMsg(translateAuthError(msg));
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setErrorMsg("");
    setSuccessMsg("");

    if (!email.trim()) {
      setErrorMsg("Informe o e-mail cadastrado na sua conta.");
      return;
    }

    setBusy(true);
    try {
      const res = await sendPasswordReset(email);
      if (res.error) {
        setErrorMsg(res.error);
        return;
      }
      setSuccessMsg(
        "Enviamos um e-mail com o link para redefinir sua senha. Verifique também a caixa de spam."
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro inesperado ao solicitar recuperação.";
      setErrorMsg(translateAuthError(msg));
    } finally {
      setBusy(false);
    }
  };

  const handleUpdatePassword = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setErrorMsg("");
    setSuccessMsg("");

    if (!password || password.length < 6) {
      setErrorMsg("A nova senha precisa ter pelo menos 6 caracteres.");
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg("As senhas digitadas não coincidem.");
      return;
    }

    setBusy(true);
    try {
      const res = await updateUserPassword(password);
      if (res.error) {
        setErrorMsg(res.error);
        return;
      }
      if (typeof window !== "undefined" && (window.location.hash || window.location.search)) {
        window.history.replaceState({}, document.title, window.location.pathname);
      }

      setPassword("");
      setConfirmPassword("");

      const client = getSupabaseClient();
      const sessionRes = client ? await client.auth.getSession() : null;
      if (sessionRes?.data.session) {
        setAuthState({ session: sessionRes.data.session, isRecovery: false });
        return;
      }

      setAuthState({ session: null, isRecovery: false });
      setMode("login");
      setSuccessMsg("Senha atualizada com sucesso! Entre com sua nova senha.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro inesperado ao atualizar senha.";
      setErrorMsg(translateAuthError(msg));
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await signOutUser();
      if (res.error) {
        await forceLocalSignOut();
      }
      setAuthState({ session: null, isRecovery: false });
      setMode("login");
      setPassword("");
      setConfirmPassword("");
      setErrorMsg("");
      setSuccessMsg("");
    } catch {
      await forceLocalSignOut();
      setAuthState({ session: null, isRecovery: false });
      setMode("login");
    } finally {
      setBusy(false);
    }
  };

  if (checkingSession) {
    return (
      <div className="auth-screen">
        <div className="card auth-card">
          <div className="auth-brand-head">
            <span className="auth-brand-mark">
              <CakeSlice size={23} />
            </span>
            <div>
              <h1>
                encomenda<span>fácil</span>
              </h1>
              <p>Verificando sua sessão...</p>
            </div>
          </div>
          <div className="soft-note">
            <Sparkles size={15} /> Preparando seu acesso com segurança.
          </div>
        </div>
      </div>
    );
  }

  if (authState.session && !authState.isRecovery) {
    return (
      <>
        {children({
          userEmail: authState.session.user?.email ?? null,
          onSignOut: handleSignOut
        })}
      </>
    );
  }

  const supabaseReady = isSupabaseConfigured && Boolean(getSupabaseClient());

  return (
    <div className="auth-screen">
      <div className="card auth-card">
        <div className="auth-brand-head">
          <span className="auth-brand-mark">
            <CakeSlice size={23} />
          </span>
          <div>
            <h1>
              encomenda<span>fácil</span>
            </h1>
            <p>Gestão simples para confeitarias e ateliês</p>
          </div>
        </div>

        {!supabaseReady && (
          <div className="auth-error">
            Configuração do Supabase Auth pendente neste ambiente. Defina as variáveis públicas{" "}
            <b>VITE_SUPABASE_URL</b> e <b>VITE_SUPABASE_ANON_KEY</b> para habilitar cadastro, login e
            recuperação de senha.
          </div>
        )}

        {(mode === "login" || mode === "signup") && (
          <div className="auth-tabs" role="tablist" aria-label="Opções de acesso">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              disabled={busy}
              className={`auth-tab ${mode === "login" ? "active" : ""}`}
              onClick={() => switchMode("login")}
            >
              Entrar
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "signup"}
              disabled={busy}
              className={`auth-tab ${mode === "signup" ? "active" : ""}`}
              onClick={() => switchMode("signup")}
            >
              Criar conta
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="auth-error" role="alert">
            {errorMsg}
          </div>
        )}

        {successMsg && (
          <div className="auth-success" role="status">
            {successMsg}
          </div>
        )}

        {mode === "login" && (
          <form onSubmit={e => void handleLogin(e)} noValidate>
            <label>
              E-mail
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="seu@email.com"
                disabled={!supabaseReady || busy}
              />
            </label>
            <label>
              Senha
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Sua senha"
                disabled={!supabaseReady || busy}
              />
            </label>
            <button
              type="submit"
              className="primary-btn auth-submit-btn"
              disabled={!supabaseReady || busy}
            >
              <LogIn size={16} /> {busy ? "Entrando..." : "Entrar no sistema"}
            </button>
            <div className="auth-link-row">
              <button
                type="button"
                className="text-btn"
                disabled={busy}
                onClick={() => switchMode("forgot")}
              >
                Esqueci minha senha
              </button>
              <button
                type="button"
                className="text-btn"
                disabled={busy}
                onClick={() => switchMode("signup")}
              >
                Criar nova conta
              </button>
            </div>
          </form>
        )}

        {mode === "signup" && (
          <form onSubmit={e => void handleSignup(e)} noValidate>
            <label>
              Nome da confeitaria <span className="field-hint">(opcional)</span>
              <input
                type="text"
                value={shopName}
                onChange={e => setShopName(e.target.value)}
                placeholder="Ex.: Ateliê Doce Mel"
                disabled={!supabaseReady || busy}
              />
            </label>
            <label>
              E-mail
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="seu@email.com"
                disabled={!supabaseReady || busy}
              />
            </label>
            <label>
              Senha
              <input
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Mínimo de 6 caracteres"
                disabled={!supabaseReady || busy}
              />
            </label>
            <label>
              Confirmar senha
              <input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                placeholder="Repita sua senha"
                disabled={!supabaseReady || busy}
              />
            </label>
            <button
              type="submit"
              className="primary-btn auth-submit-btn"
              disabled={!supabaseReady || busy}
            >
              <UserPlus size={16} /> {busy ? "Criando conta..." : "Criar conta"}
            </button>
            <div className="auth-link-row">
              <button
                type="button"
                className="text-btn"
                disabled={busy}
                onClick={() => switchMode("login")}
              >
                Já tenho conta
              </button>
            </div>
          </form>
        )}

        {mode === "forgot" && (
          <form onSubmit={e => void handleForgotPassword(e)} noValidate>
            <p style={{ marginTop: 0, marginBottom: "14px", fontSize: "12px", color: "#776557" }}>
              Informe seu e-mail para receber um link seguro de redefinição de senha.
            </p>
            <label>
              E-mail cadastrado
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="seu@email.com"
                disabled={!supabaseReady || busy}
              />
            </label>
            <button
              type="submit"
              className="primary-btn auth-submit-btn"
              disabled={!supabaseReady || busy}
            >
              <Mail size={16} /> {busy ? "Enviando link..." : "Enviar link de recuperação"}
            </button>
            <div className="auth-link-row">
              <button
                type="button"
                className="text-btn"
                disabled={busy}
                onClick={() => switchMode("login")}
              >
                Voltar para o login
              </button>
            </div>
          </form>
        )}

        {mode === "update-password" && (
          <form onSubmit={e => void handleUpdatePassword(e)} noValidate>
            <p style={{ marginTop: 0, marginBottom: "14px", fontSize: "12px", color: "#776557" }}>
              Defina uma nova senha de acesso para a sua conta.
            </p>
            <label>
              Nova senha
              <input
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Mínimo de 6 caracteres"
                disabled={!supabaseReady || busy}
              />
            </label>
            <label>
              Confirmar nova senha
              <input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                placeholder="Repita a nova senha"
                disabled={!supabaseReady || busy}
              />
            </label>
            <button
              type="submit"
              className="primary-btn auth-submit-btn"
              disabled={!supabaseReady || busy}
            >
              <KeyRound size={16} /> {busy ? "Salvando senha..." : "Salvar nova senha"}
            </button>
            <div className="auth-link-row">
              <button
                type="button"
                className="text-btn"
                disabled={busy}
                onClick={() => void handleSignOut()}
              >
                Voltar para o login
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
