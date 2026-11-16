import type { AuthUser } from "~/lib/auth/resources.server";
import { ChatSearchDialog } from "~/features/chat-archive/ChatSearchDialog";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useRef } from "react";
import { NavLink } from "react-router";
import { useConversations } from "~/features/conversations/ConversationProvider";
import { ConversationList } from "~/features/conversations/components/ConversationList";
import { SquarePen, Settings, UserRound, UsersRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLogout } from "~/lib/auth/LogoutProvider";
import { LogOut } from "lucide-react";

export function AppSidebar({
  onNavigate,
  user,
}: {
  onNavigate?: () => void;
  user: AuthUser;
}) {
  const { t } = useTranslation();
  const manager = useConversations();
  const logout = useLogout();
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
        className="sidebar-action font-medium"
      >
        <SquarePen size={17} aria-hidden="true" />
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
        className="sidebar-action mt-1"
      >
        <UsersRound size={17} aria-hidden="true" />
        {t("characters.navigation")}
      </NavLink>
      <div className="mt-6 min-h-0 flex-1 overflow-y-auto">
        <h2 className="px-2 text-xs font-medium text-muted">
          {t("sidebar.recent")}
        </h2>
        <ConversationList
          onNavigate={onNavigate}
          onFallbackFocus={() => newChatButton.current?.focus()}
        />
      </div>
      <div className="mt-6 shrink-0">
        <NavLink
          to="/settings"
          onClick={onNavigate}
          className="mb-2 flex w-full items-center gap-3 rounded-control px-3 py-2.5 text-left text-sm text-muted hover:bg-hover aria-[current=page]:bg-active aria-[current=page]:text-ink"
        >
          <Settings size={17} aria-hidden="true" />
          {t("sidebar.settings")}
        </NavLink>
        <div
          className="flex w-full min-w-0 items-center gap-3 rounded-control p-2 text-left"
          aria-label={t("auth.account")}
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-control text-muted">
            <UserRound size={17} aria-hidden="true" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm text-ink">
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
              <LogOut size={17} aria-hidden="true" />
              {t(logout.busy ? "auth.loggingOut" : "auth.logout")}
            </button>
            {logout.error && (
              <p role="alert" className="mt-2 px-3 text-sm text-ink">
                {t(`auth.logoutErrors.${logout.error}`)}
              </p>
            )}
          </>
        )}
        <p className="mt-4 px-2 text-[11px] text-muted">
          {t("sidebar.footer")}
        </p>
      </div>
    </nav>
  );
}
