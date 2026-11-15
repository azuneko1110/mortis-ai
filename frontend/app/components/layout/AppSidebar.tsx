import { ChatSearchDialog } from "~/features/chat-archive/ChatSearchDialog";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useRef } from "react";
import { NavLink } from "react-router";
import { useConversations } from "~/features/conversations/ConversationProvider";
import { ConversationList } from "~/features/conversations/components/ConversationList";
import { Plus, Settings, UserRound, UsersRound } from "lucide-react";
import { useTranslation } from "react-i18next";

export function AppSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const manager = useConversations();
  const newChatButton = useRef<HTMLButtonElement>(null);
  return (
    <nav
      aria-label={t("sidebar.navigation")}
      className="flex min-h-0 flex-1 flex-col px-4 pb-4 pt-6"
    >
      <button
        type="button"
        ref={newChatButton}
        disabled={!manager.isReady || manager.busy}
        onClick={async () => {
          if (
            await manager.createConversation(t("conversations.defaultTitle"))
          ) {
            onNavigate?.();
          }
        }}
        className="primary-button flex w-full items-center justify-center gap-2 px-4 py-3 text-sm"
      >
        <Plus size={17} aria-hidden="true" />
        {t("sidebar.newChat")}
      </button>
      <ApiFeedback error={manager.error} />
      <ChatSearchDialog
        conversationId={manager.activeConversationId}
        onNavigate={onNavigate}
      />
      <NavLink
        to="/characters"
        onClick={onNavigate}
        className="mt-3 flex items-center gap-3 rounded-control px-3 py-2.5 text-sm text-muted hover:bg-accent-surface aria-[current=page]:bg-accent-surface aria-[current=page]:text-ink motion-safe:transition-colors"
      >
        <UsersRound size={17} aria-hidden="true" />
        {t("characters.navigation")}
      </NavLink>
      <NavLink
        to="/import"
        onClick={onNavigate}
        className="mt-2 rounded-control px-3 py-2.5 text-sm text-muted hover:bg-accent-surface aria-[current=page]:text-ink"
      >
        {t("legacyImport.navigation")}
      </NavLink>
      <div className="mt-8 min-h-0 flex-1 overflow-y-auto">
        <h2 className="px-2 text-xs font-medium text-muted">
          {t("sidebar.recent")}
        </h2>
        <ConversationList
          onNavigate={onNavigate}
          onFallbackFocus={() => newChatButton.current?.focus()}
        />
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
