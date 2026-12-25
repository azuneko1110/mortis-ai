export { pageLoader as loader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { useRef } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { ChatSearchDialog } from "~/features/chat-archive/ChatSearchDialog";
import { CharacterPage } from "~/features/characters/components/CharacterPage";
import { ConversationList } from "~/features/conversations/components/ConversationList";
import { useConversations } from "~/features/conversations/ConversationProvider";

/** The conversations as a page of their own: phones have no sidebar to list them. */
export default function Chats() {
  const { t } = useTranslation();
  const manager = useConversations();
  const content = useRef<HTMLDivElement>(null);
  return (
    <CharacterPage title={t("conversations.navigation")}>
      <div ref={content} className="max-w-3xl">
        <ChatSearchDialog
          conversationId={null}
          className="flex min-h-11 w-full items-center gap-3 rounded-control border border-input-line bg-canvas px-3 text-left text-sm text-muted hover:bg-hover"
        />
        <ConversationList
          page
          onFallbackFocus={() =>
            content.current?.querySelector("button")?.focus()
          }
        />
        {manager.isReady && manager.conversations.length === 0 && (
          <Link to="/characters" className="secondary-button mt-4 min-h-11">
            {t("conversations.findCharacter")}
          </Link>
        )}
      </div>
    </CharacterPage>
  );
}
