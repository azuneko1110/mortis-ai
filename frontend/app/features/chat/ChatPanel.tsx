import { Link } from "react-router";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useTranslation } from "react-i18next";
import { WelcomeScreen } from "~/components/chat/WelcomeScreen";
import { ChatInput } from "./components/ChatInput";
import { ChatMessageList } from "./components/ChatMessageList";
import { useChat } from "./hooks/useChat";
import { CharacterAvatar } from "../characters/components/CharacterAvatar";

export function ChatPanel() {
  const { t } = useTranslation();
  const {
    conversationId,
    targetMessage,
    browsing,
    hasOlder,
    hasNewer,
    character,
    portrait,
    messages,
    isResponding,
    error,
    historyError,
    loading,
    sendMessage,
    streamingText,
    streamingSegments,
    canRetry,
    isGenerating,
    stopGeneration,
    retryGeneration,
  } = useChat();
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {conversationId && (
        <Link
          to={`/conversations/${conversationId}/summary`}
          className="shrink-0 self-end px-4 py-2 text-sm text-focus underline"
        >
          {t("summaries.title")}
        </Link>
      )}
      {character && (
        <section
          aria-label={t("characters.chatHeader")}
          className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3 sm:px-8"
        >
          <CharacterAvatar avatar={character.avatar} portrait={portrait} />
          <p className="min-w-0 truncate text-sm font-medium">
            {character.name}
          </p>
        </section>
      )}
      {conversationId && (hasOlder || hasNewer || browsing) && (
        <nav
          aria-label={t("chat.history")}
          className="flex flex-wrap justify-center gap-4 px-4 py-2 text-sm text-focus"
        >
          {hasOlder && messages[0] && (
            <Link
              to={`/?conversation=${conversationId}&before=${messages[0].id}`}
            >
              {t("archive.older")}
            </Link>
          )}
          {hasNewer && messages.at(-1) && (
            <Link
              to={`/?conversation=${conversationId}&after=${messages.at(-1)!.id}`}
            >
              {t("archive.newer")}
            </Link>
          )}
          {browsing && (
            <Link to={`/?conversation=${conversationId}`}>
              {t("archive.latest")}
            </Link>
          )}
        </nav>
      )}
      {messages.length === 0 ? (
        <div
          role="region"
          aria-label={t("chat.empty")}
          className="flex min-h-0 flex-1 flex-col overflow-y-auto"
        >
          {!historyError && <WelcomeScreen />}
        </div>
      ) : (
        <ChatMessageList
          key={conversationId}
          messages={messages}
          targetMessage={targetMessage}
          browsing={browsing}
          isResponding={isGenerating}
          avatar={character?.avatar}
          portrait={portrait}
          streamingText={streamingText}
          streamingSegments={streamingSegments}
        />
      )}
      <ApiFeedback error={error} retry={Boolean(historyError)} />
      {canRetry && !isResponding && (
        <button
          type="button"
          onClick={retryGeneration}
          className="mx-auto text-sm text-focus underline"
        >
          {t("chat.retryResponse")}
        </button>
      )}
      <ChatInput
        conversationId={conversationId}
        isResponding={isResponding || Boolean(historyError)}
        loading={loading}
        onSend={sendMessage}
        onStop={stopGeneration}
        canStop={isGenerating}
      />
    </div>
  );
}
