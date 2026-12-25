import { Images, MessageCircle, Settings, UsersRound } from "lucide-react";
import { Link, useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { isTopLevel } from "./mobile";

const items = [
  { to: "/chats", label: "conversations.navigation", icon: MessageCircle },
  { to: "/characters", label: "characters.navigation", icon: UsersRound },
  { to: "/gallery", label: "gallery.navigation", icon: Images },
  { to: "/settings", label: "sidebar.settings", icon: Settings },
] as const;

/** The main destinations on phones, where there is no sidebar. */
export function MobileNav() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  // Other pages have a composer or action bar at the bottom, and a back link instead.
  if (!isTopLevel(pathname)) return null;
  return (
    <nav
      aria-label={t("sidebar.navigation")}
      className="grid shrink-0 grid-cols-4 border-t border-line bg-canvas pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {items.map(({ to, label, icon: Icon }) => (
        <Link
          key={to}
          to={to}
          aria-current={pathname.startsWith(to) ? "page" : undefined}
          className="flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 text-xs text-muted focus-visible:-outline-offset-4 aria-[current=page]:font-medium aria-[current=page]:text-brand-primary dark:aria-[current=page]:text-brand-soft"
        >
          <Icon size={22} aria-hidden="true" />
          <span className="max-w-full truncate px-1">{t(label)}</span>
        </Link>
      ))}
    </nav>
  );
}
