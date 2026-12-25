import { useEffect, useRef, useState } from "react";
import { data, Link } from "react-router";
import { Eye, EyeOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Route } from "./+types/login";
import { createApiClient } from "~/lib/api/client.server";
import { guestAccess, user } from "~/lib/auth/resources.server";
import { safeReturnTo } from "~/lib/auth/return-to";
import {
  initializeCsrf,
  signIn,
  LoginFailure,
  type LoginCode,
} from "~/lib/auth/login.client";
export { authHeaders as headers } from "~/lib/auth/headers";

export async function loader({ request }: Route.LoaderArgs) {
  // Both only add hints: the form must also work while the backend does not answer.
  const client = createApiClient(request, { timeout: 2000 });
  const [guests, guest] = await Promise.all([
    guestAccess(client),
    client
      .request("/api/auth/me", user, { expectedStatus: 200 })
      .then((account) => account.role === "GUEST")
      .catch(() => false),
  ]);
  return data(
    {
      returnTo: safeReturnTo(new URL(request.url).searchParams.get("returnTo")),
      guests,
      guest,
    },
    {
      headers: client.responseHeaders({ "Cache-Control": "private, no-store" }),
    },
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
    <div className="login-page grid min-h-dvh gap-3 max-lg:grid-rows-[auto_1fr] md:p-3.5 lg:grid-cols-2">
      <div className="flex flex-col justify-between gap-6 px-5 pt-6 lg:px-8 lg:pb-6">
        <div className="flex items-center gap-3">
          <img
            src="/mortis.png"
            alt=""
            width={40}
            height={40}
            className="size-10 shrink-0 object-contain lg:hidden"
          />
          <span className="wordmark">{t("app.name")}</span>
        </div>
        <img
          src="/mortis-large.webp"
          alt=""
          width={720}
          height={720}
          className="aspect-square m-auto h-[min(60dvh,32rem)] w-auto object-contain max-lg:hidden"
        />
      </div>
      <main className="flex justify-center px-5 py-8 md:items-center md:rounded-shell md:bg-canvas">
        <section aria-labelledby="login-title" className="w-full max-w-[400px]">
          <h1 id="login-title" className="page-title">
            {t("auth.welcomeBack")}
          </h1>
          <p className="text-muted mt-2 text-sm">{t("auth.subtitle")}</p>
          {loaderData.guest && (
            <p className="text-muted mt-4 text-sm leading-6">
              {t("guest.signInWarning")}
            </p>
          )}
          <form
            method="post"
            action="/auth/login"
            noValidate
            onSubmit={submit}
            aria-busy={busy}
            className="mt-7 sm:mt-8"
          >
            <div className="mb-5">
              <label
                htmlFor="login-email"
                className="mb-2 block text-sm font-medium"
              >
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
                className="text-field"
              />
            </div>
            <div className="mb-6">
              <label
                htmlFor="login-password"
                className="mb-2 block text-sm font-medium"
              >
                {t("auth.password")}
              </label>
              <div className="relative">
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
                  className="text-field login-password"
                />
                <button
                  type="button"
                  className="login-password-toggle absolute inset-y-0 right-1 flex w-11 items-center justify-center rounded-button-sm"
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
                className="mb-4 px-3 text-sm outline-none"
              >
                {t(`auth.errors.${error}`)}
              </p>
            )}
            {!csrf && !error && (
              <p role="status" className="text-muted mb-4 text-sm">
                {t("auth.initializing")}
              </p>
            )}
            {!csrf && error && (
              <button
                type="button"
                className="mb-4 text-sm underline underline-offset-4"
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
              className="brand-button brand-button-page w-full"
            >
              {t(busy ? "auth.signingIn" : "auth.login")}
            </button>
            <noscript>
              <p className="text-muted mt-4 text-sm">
                {t("auth.requiresJavaScript")}
              </p>
            </noscript>
          </form>
          {loaderData.guests && (
            <Link
              to="/characters?tab=discover"
              className="soft-button mt-6 min-h-12 w-full"
            >
              {t("guest.browse")}
            </Link>
          )}
          <Link
            to="/gallery"
            className="text-muted mt-4 flex min-h-11 items-center justify-center text-sm underline underline-offset-4"
          >
            {t("auth.browseGallery")}
          </Link>
        </section>
      </main>
    </div>
  );
}
