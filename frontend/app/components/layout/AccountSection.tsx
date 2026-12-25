import { LogIn, LogOut, UserRound } from "lucide-react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { useLogout } from "~/lib/auth/LogoutProvider";
import type { AuthUser } from "~/lib/auth/resources.server";

/** Who is signed in, with the way out; for guests, the way in. */
export function AccountSection({ user }: { user: AuthUser }) {
  const { t } = useTranslation();
  const logout = useLogout();
  // A guest who logs out could never return, so only signing in is offered.
  if (user.role === "GUEST")
    return (
      <div>
        <div className="px-3.5 max-md:px-1">
          <p className="text-sm font-bold">{t("guest.label")}</p>
          <p className="mt-1 text-xs leading-5 text-muted">
            {t("guest.dataNotice")}
          </p>
        </div>
        <Link
          to="/login"
          className="primary-button mt-3 flex min-h-11 w-full items-center justify-center gap-2 text-sm"
        >
          <LogIn size={16} aria-hidden="true" />
          {t("auth.login")}
        </Link>
      </div>
    );
  return (
    <>
      <div
        className="flex w-full min-w-0 items-center gap-3 rounded-control px-1.5 py-2 text-left"
        aria-label={t("auth.account")}
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-control bg-tint text-on-tint">
          <UserRound size={17} aria-hidden="true" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-ink">
            {user.displayName || user.email}
          </span>
          <span className="mt-0.5 block text-xs text-muted">
            {t("auth.signedIn")}
          </span>
        </span>
      </div>
      {logout && (
        <>
          <button
            type="button"
            className="sidebar-action mt-1"
            disabled={logout.busy || !logout.ready}
            aria-busy={logout.busy}
            onClick={() => void logout.logout()}
          >
            <LogOut size={19} aria-hidden="true" />
            {t(logout.busy ? "auth.loggingOut" : "auth.logout")}
          </button>
          {logout.error && (
            <p role="alert" className="mt-2 px-3 text-sm text-ink">
              {t(`auth.logoutErrors.${logout.error}`)}
            </p>
          )}
        </>
      )}
    </>
  );
}
