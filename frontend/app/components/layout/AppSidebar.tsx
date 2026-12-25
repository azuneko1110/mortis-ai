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
      className="flex min-h-0 flex-1 flex-col px-4 pb-4 pt-6"
    >
      <Link
        to="/characters/new"
        ref={createCharacterLink}
        className="sidebar-action font-medium"
      >
        <UserRoundPlus size={17} aria-hidden="true" />
        {t("sidebar.createCharacter")}
      </Link>
      <ApiFeedback error={manager.error} />
      <ChatSearchDialog conversationId={manager.activeConversationId} />
      <Link
        to="/characters"
        aria-current={onCharacterPage(pathname) ? "page" : undefined}
        className="sidebar-action mt-1"
      >
        <UsersRound size={17} aria-hidden="true" />
        {t("characters.navigation")}
      </Link>
      <NavLink to="/gallery" className="sidebar-action mt-1">
        <Images size={17} aria-hidden="true" />
        {t("gallery.navigation")}
      </NavLink>
      <div className="mt-6 min-h-0 flex-1 overflow-y-auto">
        <h2 className="px-2 text-xs font-medium text-muted">
          {t("sidebar.recent")}
        </h2>
        <ConversationList
          onFallbackFocus={() => createCharacterLink.current?.focus()}
        />
      </div>
      <div className="mt-6 shrink-0">
        <NavLink
          to="/settings"
          className="mb-2 flex w-full items-center gap-3 rounded-control px-3 py-2.5 text-left text-sm text-muted hover:bg-hover aria-[current=page]:bg-active aria-[current=page]:text-ink"
        >
          <Settings size={17} aria-hidden="true" />
          {t("sidebar.settings")}
        </NavLink>
        <AccountSection user={user} />
        <p className="mt-4 px-2 text-[11px] text-muted">
          {t("sidebar.footer")}
        </p>
      </div>
    </nav>
  );
}
