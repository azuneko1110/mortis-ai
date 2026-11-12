import {
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sparkles,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { LanguageSwitcher } from "../common/LanguageSwitcher";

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
        <div className="flex items-center gap-2.5">
          <Sparkles
            size={20}
            className="hidden text-focus min-[380px]:block"
            aria-hidden="true"
          />
          <span className="whitespace-nowrap text-sm font-semibold tracking-tight sm:text-base">
            {t("app.name")}
          </span>
        </div>
      </div>
      <div className="flex items-center gap-1 sm:gap-3">
        <LanguageSwitcher />
        <button
          type="button"
          disabled
          className="icon-button"
          aria-label={t("header.settings")}
          title={t("header.settings")}
        >
          <Settings size={19} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
