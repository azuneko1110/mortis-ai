import type { ReactNode } from "react";
import { LogIn } from "lucide-react";
import { Link, useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { onCharacterPage } from "~/features/public-characters/model";

/** The frame of public pages for visitors who are not signed in. */
export function VisitorLayout({
  children,
  guestAccess,
}: {
  children: ReactNode;
  guestAccess: boolean;
}) {
  const { t } = useTranslation();
  const { pathname, search } = useLocation();
  return (
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-canvas">
      <a
        href="#main-content"
        className="sr-only fixed left-4 top-4 z-50 rounded-control bg-active px-4 py-2 text-ink focus:not-sr-only"
      >
        {t("app.skipToContent")}
      </a>
      <header className="flex h-16 shrink-0 items-center justify-between gap-3 px-4 sm:px-8">
        <div className="flex items-center gap-2.5">
          <img
            src="/mortis.png"
            alt=""
            width={32}
            height={32}
            className="size-8 shrink-0 object-contain"
          />
          <span
            className={`font-semibold tracking-tight ${guestAccess ? "sr-only sm:not-sr-only" : ""}`}
          >
            {t("app.name")}
          </span>
        </div>
        {guestAccess && (
          <nav
            aria-label={t("sidebar.navigation")}
            className="flex min-w-0 flex-1 gap-1"
          >
            {(
              [
                ["/characters", "characters.navigation"],
                ["/gallery", "gallery.navigation"],
              ] as const
            ).map(([to, label]) => (
              <Link
                key={to}
                to={to}
                aria-current={
                  (
                    to === "/characters"
                      ? onCharacterPage(pathname)
                      : pathname === to
                  )
                    ? "page"
                    : undefined
                }
                className="flex min-h-11 items-center rounded-control px-3 text-sm text-muted hover:bg-hover aria-[current=page]:text-ink"
              >
                {t(label)}
              </Link>
            ))}
          </nav>
        )}
        <Link
          to={`/login?returnTo=${encodeURIComponent(pathname + search)}`}
          className="secondary-button gap-2"
        >
          <LogIn size={16} aria-hidden="true" />
          {t("auth.login")}
        </Link>
      </header>
      <main
        id="main-content"
        tabIndex={-1}
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden outline-none"
      >
        {children}
      </main>
    </div>
  );
}
