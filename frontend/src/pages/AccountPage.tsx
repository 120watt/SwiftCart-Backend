import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { KeyRound, LogOut, ShieldCheck, UserPlus } from "lucide-react";
import { api } from "../lib/apiClient";
import {
  clearAuthSession,
  setAuthSession,
  useAuthSession,
} from "../lib/authStore";
import { utf8ByteLength } from "../lib/format";
import { ErrorBanner } from "../components/ErrorBanner";

function randomDemoPassword(): string {
  const suffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `synth-${suffix}`;
}

export function AccountPage() {
  const session = useAuthSession();
  const queryClient = useQueryClient();

  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<unknown>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!session) return;
    const id = setInterval(() => setNowMs(Date.now()), 5000);
    return () => clearInterval(id);
  }, [session]);

  function validateInputs(eVal: string, pVal: string): string | null {
    const trimmed = eVal.trim();
    if (!trimmed || trimmed.length > 254 || !trimmed.includes("@")) {
      return "Enter a valid email address (up to 254 characters).";
    }
    if (pVal.length < 8) {
      return "Password must be at least 8 characters.";
    }
    if (utf8ByteLength(pVal) > 72) {
      return "Password must be at most 72 UTF-8 bytes (bcrypt limit).";
    }
    return null;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setValidationError(null);
    setApiError(null);
    setStatusMessage(null);

    const errMsg = validateInputs(email, password);
    if (errMsg) {
      setValidationError(errMsg);
      return;
    }

    setBusy(true);
    try {
      const normalizedEmail = email.trim().toLowerCase();
      if (mode === "register") {
        const reg = await api.register(normalizedEmail, password, "storefront");
        const login = await api.login(reg.data.email, password, "storefront");
        setAuthSession({
          token: login.data.token,
          id: login.data.id,
          email: reg.data.email,
          role: login.data.role,
        });
        setStatusMessage(
          `Registered customer account #${reg.data.id} (${reg.data.email}) and signed in.`,
        );
      } else {
        const login = await api.login(normalizedEmail, password, "storefront");
        setAuthSession({
          token: login.data.token,
          id: login.data.id,
          email: normalizedEmail,
          role: login.data.role,
        });
        setStatusMessage(
          `Signed in as account #${login.data.id} (${login.data.role}).`,
        );
      }
      setPassword("");
      void queryClient.invalidateQueries({ queryKey: ["cart"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    } catch (err) {
      setApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateSyntheticCustomer() {
    setValidationError(null);
    setApiError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      setPassword("");
      const unique =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID().slice(0, 8)
          : Math.random().toString(36).slice(2, 10);
      const synthEmail = `demo-${unique}@example.test`;
      const synthPassword = randomDemoPassword();
      const reg = await api.register(synthEmail, synthPassword, "storefront");
      const login = await api.login(reg.data.email, synthPassword, "storefront");
      setAuthSession({
        token: login.data.token,
        id: login.data.id,
        email: reg.data.email,
        role: login.data.role,
      });
      setStatusMessage(
        `Created and signed in synthetic customer #${reg.data.id} (${reg.data.email}). Token is held in memory only.`,
      );
      void queryClient.invalidateQueries({ queryKey: ["cart"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    } catch (err) {
      setApiError(err);
    } finally {
      setBusy(false);
    }
  }

  function handleLogout() {
    clearAuthSession();
    setPassword("");
    setEmail("");
    setStatusMessage("Signed out. In-memory bearer token cleared.");
    queryClient.removeQueries({ queryKey: ["cart"] });
    queryClient.removeQueries({ queryKey: ["orders"] });
  }

  const remainingMin =
    session?.expiresAtMs !== null && session?.expiresAtMs !== undefined
      ? Math.max(0, Math.round((session.expiresAtMs - nowMs) / 60000))
      : null;

  return (
    <div className="stack">
      <div className="page-header">
        <h1 className="page-title">Account &amp; Session</h1>
        <p className="page-subtitle">
          Authentication uses <span className="mono">/api/v1/auth/register</span>{" "}
          and <span className="mono">/api/v1/auth/login</span> (1-hour HS256 JWT,
          capped at 30 auth requests/min). Tokens stay strictly in memory.
        </p>
      </div>

      {statusMessage && <div className="notice notice-ok">{statusMessage}</div>}
      {validationError && (
        <div className="notice notice-err" role="alert">
          {validationError}
        </div>
      )}
      {apiError !== null && (
        <ErrorBanner error={apiError} onDismiss={() => setApiError(null)} />
      )}

      {session && (
        <section className="panel stack">
          <div
            className="row"
            style={{ justifyContent: "space-between", alignItems: "center" }}
          >
            <div className="row" style={{ gap: 8 }}>
              <ShieldCheck size={18} color="var(--primary)" />
              <h2 className="panel-title">Active Session</h2>
            </div>
            <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={handleLogout}>
              <LogOut size={14} /> Sign Out
            </button>
          </div>
          <div className="grid grid-4">
            <div className="stat-card">
              <div className="stat-label">Account ID</div>
              <div className="stat-value">#{session.id}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Email</div>
              <div className="mono" style={{ marginTop: 6, fontWeight: 600 }}>
                {session.email}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Role</div>
              <div style={{ marginTop: 6 }}>
                <span
                  className={
                    session.role === "admin"
                      ? "badge badge-warn"
                      : "badge badge-ok"
                  }
                >
                  {session.role}
                </span>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Token TTL</div>
              <div className="stat-value">
                {remainingMin !== null ? `${remainingMin}m` : "1h"}
              </div>
              <div className="stat-meta">Held in memory; never logged</div>
            </div>
          </div>
        </section>
      )}

      <div className="grid grid-2">
        <section className="panel stack">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 className="panel-title">
              {mode === "login" ? "Sign In" : "Register Customer"}
            </h2>
            <div className="row" style={{ gap: 4 }}>
              <button
                type="button"
                className={`btn btn-sm ${mode === "login" ? "btn-primary" : ""}`}
                onClick={() => {
                  setMode("login");
                  setValidationError(null);
                  setApiError(null);
                }}
              >
                <KeyRound size={13} /> Sign In
              </button>
              <button
                type="button"
                className={`btn btn-sm ${mode === "register" ? "btn-primary" : ""}`}
                onClick={() => {
                  setMode("register");
                  setValidationError(null);
                  setApiError(null);
                }}
              >
                <UserPlus size={13} /> Register
              </button>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="stack">
            <label className="field">
              <span className="field-label">Email</span>
              <input
                className="input"
                type="email"
                autoComplete="email"
                required
                placeholder="customer@example.test"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>

            <label className="field">
              <span className="field-label">
                Password (8+ chars, max 72 UTF-8 bytes)
              </span>
              <input
                className="input"
                type="password"
                autoComplete={
                  mode === "login" ? "current-password" : "new-password"
                }
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy}
            >
              {busy
                ? "Authenticating..."
                : mode === "login"
                  ? "Sign In"
                  : "Register & Sign In"}
            </button>
          </form>
        </section>

        <section className="panel stack">
          <h2 className="panel-title">Quick Synthetic Customer</h2>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            Generate a disposable synthetic customer account (
            <span className="mono">demo-...@example.test</span>) and sign in
            immediately for storefront or lab testing. No seeded passwords or
            secrets are embedded in frontend code.
          </p>
          <div>
            <button
              type="button"
              className="btn btn-accent"
              disabled={busy}
              onClick={handleCreateSyntheticCustomer}
            >
              <UserPlus size={14} /> Create &amp; Sign In Synthetic Customer
            </button>
          </div>
          <div className="notice" style={{ fontSize: 12.5 }}>
            <strong>Notes on credentials:</strong>
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              <li>
                Registration always creates a <span className="mono">customer</span>{" "}
                account.
              </li>
              <li>
                To exercise <span className="mono">POST /api/v1/admin/products/:id/restock</span>,
                sign in manually with your local seeded admin account from{" "}
                <span className="mono">.env</span>.
              </li>
              <li>
                Authentication routes are rate-limited to 30 requests/minute per
                IP.
              </li>
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}
