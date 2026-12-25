import type { AuthUser } from "~/lib/auth/resources.server";
import { ChatSearchDialog } from "~/features/chat-archive/ChatSearchDialog";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useRef } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { onCharacterPage } from "~/features/public-characters/model";
import { useConversations } from "~/features/conversations/ConversationProvider";
import { ConversationList } from "~/features/conversations/components/ConversationList";
import { Images, UserRoundPlus, Settings, UsersRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AccountSection } from "./AccountSection";

export function AppSidebar({ user }: { user: AuthUser }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const manager = useConversations();
  const createCharacterLink = useRef<HTMLAnchorElement>(null);
  return (
    <nav
      aria-label={t("sidebar.navigation")}
      className="flex min-h-0 flex-1 flex-col pt-3"
    >
      <Link
        to="/characters/new"
        ref={createCharacterLink}
        className="primary-button mb-2 flex h-12 shrink-0 items-center justify-center gap-2 px-4 text-[0.9375rem]"
      >
        <UserRoundPlus size={19} aria-hidden="true" />
        {t("sidebar.createCharacter")}
      </Link>
      <ApiFeedback error={manager.error} />
      <ChatSearchDialog conversationId={manager.activeConversationId} />
      <Link
        to="/characters"
        aria-current={onCharacterPage(pathname) ? "page" : undefined}
        className="sidebar-action mt-1"
      >
        <UsersRound size={19} aria-hidden="true" />
        {t("characters.navigation")}
      </Link>
      <NavLink to="/gallery" className="sidebar-action mt-1">
        <Images size={19} aria-hidden="true" />
        {t("gallery.navigation")}
      </NavLink>
      <div className="mt-6 min-h-0 flex-1 overflow-y-auto">
        <h2 className="px-3.5 text-[0.8125rem] font-medium text-muted">
          {t("sidebar.recent")}
        </h2>
        <ConversationList
          onFallbackFocus={() => createCharacterLink.current?.focus()}
        />
      </div>
      <div className="mt-3 shrink-0">
        <NavLink to="/settings" className="sidebar-action mb-1">
          <Settings size={19} aria-hidden="true" />
          {t("sidebar.settings")}
        </NavLink>
        <div
          className={
            user.role === "GUEST" ? "mt-3 border-t border-line pt-4" : undefined
          }
        >
          <AccountSection user={user} />
        </div>
      </div>
    </nav>
  );
}
