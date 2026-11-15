import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useTranslation } from "react-i18next";

interface AppHeaderProps {
  sidebarOpen: boolean;
  mobileOpen: boolean;
  onToggleSidebar: () => void;
  onOpenMobile: () => void;
}

export function AppHeader({
  sidebarOpen,
  mobileOpen,
  onToggleSidebar,
  onOpenMobile,
}: AppHeaderProps) {
  const { t } = useTranslation();
  return (
    <header className="flex h-18 shrink-0 items-center justify-between gap-2 border-b border-line bg-canvas px-3 sm:px-6">
      <div className="flex min-w-0 items-center gap-2 sm:gap-4">
        <button
          type="button"
          className="icon-button hidden md:flex"
          onClick={onToggleSidebar}
          aria-label={t(
            sidebarOpen ? "header.collapseSidebar" : "header.expandSidebar",
          )}
          aria-expanded={sidebarOpen}
          aria-controls="desktop-sidebar"
        >
          {sidebarOpen ? (
            <PanelLeftClose size={19} aria-hidden="true" />
          ) : (
            <PanelLeftOpen size={19} aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          className="icon-button md:hidden"
          onClick={onOpenMobile}
          aria-label={t("header.openSidebar")}
          aria-expanded={mobileOpen}
          aria-controls="mobile-sidebar"
        >
          <PanelLeftOpen size={19} aria-hidden="true" />
        </button>
        {sidebarOpen && (
          <span className="hidden text-sm font-medium text-muted md:block">
            {t("chat.messages")}
          </span>
        )}
        <div
          className={`flex items-center gap-2.5 ${sidebarOpen ? "md:hidden" : ""}`}
        >
          <img
            src="/mortis.png"
            alt=""
            width={32}
            height={32}
            className="hidden size-8 shrink-0 object-contain min-[380px]:block"
          />
          <span className="whitespace-nowrap text-sm font-semibold tracking-tight sm:text-base">
            {t("app.name")}
          </span>
        </div>
      </div>
    </header>
  );
}
