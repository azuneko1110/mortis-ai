// Browser-only test harness served by Vite. Never included in application routes.
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";
import i18next from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import en from "../../app/i18n/locales/en.json";
import zh from "../../app/i18n/locales/zh-CN.json";
import {
  ProtectedSession,
  useProtectedSession,
} from "../../app/lib/auth/ProtectedSession";
import { CsrfProvider, useCsrf } from "../../app/lib/auth/CsrfForm";
import { LogoutProvider } from "../../app/lib/auth/LogoutProvider";
import { authExpired } from "../../app/lib/auth/response.client";
const calls: {
  signal: AbortSignal;
  resolve: () => void;
  reject: () => void;
}[] = [];
const scopes: AbortSignal[] = [];
const endings: (() => void)[] = [];
let cleanups = 0;
const originalFetch = window.fetch;
window.fetch = (input, options) => {
  if (input !== "/auth/csrf") return originalFetch(input, options);
  return new Promise<Response>((resolve, reject) => {
    const index = calls.length;
    calls.push({
      signal: options!.signal!,
      resolve: () =>
        resolve(
          Response.json({
            token: `synthetic-${index}`,
            headerName: "X-CSRF-TOKEN",
            parameterName: "_csrf",
          }),
        ),
      reject: () => reject(new Error("Synthetic failure")),
    });
  });
};
const control = {
  snapshot: () => ({
    calls: calls.map((c) => ({ aborted: c.signal.aborted })),
    scopes: scopes.map((s) => ({ aborted: s.aborted })),
    cleanups,
  }),
  resolve: (index: number) => calls[index].resolve(),
  reject: (index: number) => calls[index].reject(),
  end: (index: number) => endings[index](),
  expire: authExpired,
};
Object.assign(window, { strictSessionTest: control });
function Probe() {
  const session = useProtectedSession()!;
  const { signal, register, end } = session;
  const csrf = useCsrf();
  useEffect(() => {
    if (!scopes.includes(signal)) {
      scopes.push(signal);
      endings.push(() => end("expired"));
    }
    return register(() => {
      cleanups++;
    });
  }, [signal, register, end]);
  return (
    <>
      <output data-testid="session">
        {session.signal.aborted ? "disposed" : "active"}
      </output>
      <output data-testid="csrf">{csrf.status}</output>
      <output data-testid="current-token">
        {csrf.token === `synthetic-${calls.length - 1}`
          ? "current"
          : "none-or-stale"}
      </output>
    </>
  );
}
function Harness() {
  const [account, setAccount] = useState(0);
  const [mounted, setMounted] = useState(true);
  return (
    <>
      <button onClick={() => setAccount((x) => x + 1)}>Switch account</button>
      <button onClick={() => setMounted(false)}>Unmount</button>
      {mounted && (
        <ProtectedSession key={account}>
          <CsrfProvider>
            <LogoutProvider>
              <Probe />
            </LogoutProvider>
          </CsrfProvider>
        </ProtectedSession>
      )}
    </>
  );
}
const i18n = i18next.createInstance();
await i18n.use(initReactI18next).init({
  lng: new URLSearchParams(location.search).get("lng") ?? "en",
  resources: { en: { translation: en }, "zh-CN": { translation: zh } },
});
const router = createMemoryRouter([{ path: "*", element: <Harness /> }]);
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <RouterProvider router={router} />
    </I18nextProvider>
  </StrictMode>,
);
