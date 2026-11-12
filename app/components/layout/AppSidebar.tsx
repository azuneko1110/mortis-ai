import { MessageSquare, Plus, Settings, UserRound } from "lucide-react";
import { useTranslation } from "react-i18next";

const conversationKeys = [
  "conversationOne",
  "conversationTwo",
  "conversationThree",
] as const;

export function AppSidebar() {
  const { t } = useTranslation();
  return (
    <nav
      aria-label={t("sidebar.navigation")}
      className="flex min-h-0 flex-1 flex-col px-4 pb-4 pt-6"
    >
      <button
        type="button"
        disabled
        title={t("sidebar.newChatUnavailable")}
        className="primary-button flex w-full items-center justify-center gap-2 px-4 py-3 text-sm"
      >
        <Plus size={17} aria-hidden="true" />
        {t("sidebar.newChat")}
      </button>
      <div className="mt-8 min-h-0 flex-1 overflow-y-auto">
        <h2 className="px-2 text-xs font-medium text-muted">
          {t("sidebar.recent")}
        </h2>
        <p className="mx-2 mt-3 inline-block rounded-control border border-line bg-canvas/60 px-2 py-0.5 text-[10px] tracking-wide text-muted">
          {t("sidebar.preview")}
        </p>
        <ul className="mt-3 space-y-1">
          {conversationKeys.map((key) => (
            <li key={key}>
              <button
                type="button"
                disabled
                aria-current={key === "conversationOne" ? "true" : undefined}
                data-selected={key === "conversationOne"}
                className="conversation-item"
              >
                <MessageSquare
                  size={16}
                  className="shrink-0"
                  aria-hidden="true"
                />
                <span className="truncate">{t(`sidebar.${key}`)}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-4 px-2 text-xs leading-5 text-muted">
          {t("sidebar.previewHint")}
        </p>
      </div>
      <div className="mt-6 shrink-0 border-t border-line pt-4">
        <button
          type="button"
          disabled
          title={t("header.settings")}
          className="mb-2 flex w-full items-center gap-3 rounded-control px-3 py-2.5 text-left text-sm text-muted disabled:cursor-not-allowed"
        >
          <Settings size={17} aria-hidden="true" />
          {t("sidebar.settings")}
        </button>
        <button
          type="button"
          disabled
          title={t("sidebar.profileHint")}
          className="flex w-full items-center gap-3 rounded-control p-2 text-left disabled:cursor-not-allowed"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-control bg-accent-surface text-muted">
            <UserRound size={17} aria-hidden="true" />
          </span>
          <span>
            <span className="block text-sm text-ink">
              {t("sidebar.profile")}
            </span>
            <span className="mt-0.5 block text-xs text-muted">
              {t("sidebar.guest")}
            </span>
          </span>
        </button>
        <p className="mt-4 px-2 text-[11px] text-muted">
          {t("sidebar.footer")}
        </p>
      </div>
    </nav>
  );
}
