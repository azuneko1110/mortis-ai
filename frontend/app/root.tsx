import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  isRouteErrorResponse,
  data,
  useRouteLoaderData,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  Link,
} from "react-router";
import type { Route } from "./+types/root";
import { I18nProvider } from "./i18n/I18nProvider";
import "@fontsource/bricolage-grotesque/700.css";
import "./app.css";
import { initialLanguage } from "./i18n/preferences";
import { cookieChatStyle } from "./features/chat/style/chatStyle";
import {
  cookieTheme,
  cookieUserBubble,
  defaultTheme,
  defaultUserBubble,
} from "./features/theme/theme";
import { ThemeProvider, useTheme } from "./features/theme/ThemeProvider";
import { ChatStyleProvider } from "./features/chat/style/ChatStyleProvider";
export function loader({ request }: Route.LoaderArgs) {
  const cookie = request.headers.get("Cookie");
  return data(
    {
      ...initialLanguage(cookie, request.headers.get("Accept-Language")),
      chatStyle: cookieChatStyle(cookie),
      theme: cookieTheme(cookie),
      userBubble: cookieUserBubble(cookie),
    },
    {
      headers: {
        "Cache-Control": "private, no-store",
        Vary: "Cookie, Accept-Language",
      },
    },
  );
}
export function headers({ loaderHeaders }: Route.HeadersArgs) {
  return loaderHeaders;
}

export function Layout({ children }: { children: ReactNode }) {
  const loaded = useRouteLoaderData<typeof loader>("root");
  const initial = loaded ?? initialLanguage(null, null);
  return (
    <I18nProvider initial={initial}>
      <ChatStyleProvider initial={loaded?.chatStyle ?? "CLASSIC"}>
        <ThemeProvider
          initialTheme={loaded?.theme ?? defaultTheme}
          initialUserBubble={loaded?.userBubble ?? defaultUserBubble}
        >
          <Document>{children}</Document>
        </ThemeProvider>
      </ChatStyleProvider>
    </I18nProvider>
  );
}

function Document({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const { theme, userBubble } = useTheme();
  return (
    <html
      lang={i18n.resolvedLanguage ?? "en"}
      data-theme={theme}
      data-user-bubble={userBubble}
    >
      <head>
        <meta charSet="utf-8" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content"
        />
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon.png" />
        <meta name="description" content={t("app.description")} />
        <title>{t("app.name")}</title>
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const { t } = useTranslation();
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  return (
    <main className="mx-auto max-w-xl px-6 py-20">
      <h1 className="page-title">
        {t(notFound ? "errors.notFound" : "errors.title")}
      </h1>
      <p className="mt-3 text-muted">
        {t(
          notFound
            ? "errors.notFoundDescription"
            : isRouteErrorResponse(error) && error.status === 503
              ? "auth.errors.backend_unavailable"
              : "errors.description",
        )}
      </p>
      <Link
        to="/characters"
        className="mt-6 inline-block text-link underline underline-offset-4"
      >
        {t("errors.home")}
      </Link>
    </main>
  );
}
