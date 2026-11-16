import { useEffect, useRef, useState } from "react";
import { data } from "react-router";
import { Eye, EyeOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Route } from "./+types/login";
import { safeReturnTo } from "~/lib/auth/return-to";
import {
  initializeCsrf,
  signIn,
  LoginFailure,
  type LoginCode,
} from "~/lib/auth/login.client";
export { authHeaders as headers } from "~/lib/auth/headers";

export function loader({ request }: Route.LoaderArgs) {
  return data(
    {
      returnTo: safeReturnTo(new URL(request.url).searchParams.get("returnTo")),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export default function Login({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [csrf, setCsrf] = useState<string | null>(null);
  const [initialization, setInitialization] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LoginCode | null>(null);
  const submitting = useRef(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void initializeCsrf(controller.signal)
      .then((token) => {
        if (!controller.signal.aborted) setCsrf(token);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("backend_unavailable");
      });
    return () => {
      controller.abort();
      active.current?.abort();
    };
  }, [initialization]);
  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !csrf) return;
    setError(null);
    if (!/^[^\s@]+@[^\s@]+$/.test(email.trim()) || !password.trim()) {
      setError("invalid_request");
      return;
    }
    submitting.current = true;
    setBusy(true);
    const controller = new AbortController();
    active.current = controller;
    let signedIn = false;
    try {
      await signIn(email.trim(), password, csrf, controller.signal);
      signedIn = true;
      // A fresh document discards previous user caches and reloads SSR identity/data.
      if (!controller.signal.aborted)
        window.location.assign(safeReturnTo(loaderData.returnTo));
    } catch (failure) {
      if (!controller.signal.aborted) {
        const code =
          failure instanceof LoginFailure
            ? failure.code
            : "backend_unavailable";
        setError(code);
        if (
          ![
            "invalid_credentials",
            "login_rate_limited",
            "invalid_request",
          ].includes(code)
        )
          setCsrf(null);
      }
    } finally {
      if (!controller.signal.aborted) {
        setPassword("");
        if (!signedIn) {
          setBusy(false);
          submitting.current = false;
        }
      }
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-12">
      <section
        aria-labelledby="login-title"
        className="w-full max-w-sm rounded-panel border border-line bg-surface-raised p-6 sm:p-8"
      >
        <div className="mb-6 flex items-center gap-3">
          <img src="/mortis.png" alt="" width={32} height={32} />
          <span className="text-lg font-semibold tracking-tight">
            {t("app.name")}
          </span>
        </div>
        <h1
          id="login-title"
          className="mb-6 text-2xl font-semibold tracking-tight"
        >
          {t("auth.login")}
        </h1>
        <form
          method="post"
          action="/auth/login"
          noValidate
          onSubmit={submit}
          aria-busy={busy}
          className="space-y-5"
        >
          <div>
            <label htmlFor="login-email" className="text-sm font-medium">
              {t("auth.email")}
            </label>
            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="username"
              required
              maxLength={254}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError(null);
              }}
              disabled={busy}
              aria-invalid={error === "invalid_request"}
              aria-describedby={error ? "login-error" : undefined}
              className="mt-1 block w-full rounded-control border border-input-line bg-surface-raised px-3 py-2.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor="login-password" className="text-sm font-medium">
              {t("auth.password")}
            </label>
            <div className="relative mt-1">
              <input
                id="login-password"
                name="password"
                type={visible ? "text" : "password"}
                autoComplete="current-password"
                required
                maxLength={1024}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError(null);
                }}
                disabled={busy}
                aria-invalid={error === "invalid_request"}
                aria-describedby={error ? "login-error" : undefined}
                className="block w-full rounded-control border border-input-line bg-surface-raised py-2.5 pl-3 pr-12 text-sm"
              />
              <button
                type="button"
                className="icon-button absolute right-0 top-0 h-full min-w-11"
                aria-label={t(
                  visible ? "auth.hidePassword" : "auth.showPassword",
                )}
                aria-pressed={visible}
                onClick={() => setVisible(!visible)}
              >
                {visible ? (
                  <EyeOff size={18} aria-hidden="true" />
                ) : (
                  <Eye size={18} aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
          {error && (
            <p
              id="login-error"
              ref={alert}
              tabIndex={-1}
              role="alert"
              className="text-sm text-ink outline-none"
            >
              {t(`auth.errors.${error}`)}
            </p>
          )}
          {!csrf && !error && (
            <p role="status" className="text-sm text-muted">
              {t("auth.initializing")}
            </p>
          )}
          {!csrf && error && (
            <button
              type="button"
              className="text-sm underline underline-offset-4"
              onClick={() => {
                setError(null);
                setInitialization((n) => n + 1);
              }}
            >
              {t("auth.retry")}
            </button>
          )}
          <button
            type="submit"
            disabled={busy || !csrf}
            className="primary-button min-h-11 w-full px-4 py-2.5 text-sm disabled:opacity-60"
          >
            {t(busy ? "auth.signingIn" : "auth.login")}
          </button>
          <noscript>
            <p className="text-sm text-muted">{t("auth.requiresJavaScript")}</p>
          </noscript>
        </form>
      </section>
    </main>
  );
}
