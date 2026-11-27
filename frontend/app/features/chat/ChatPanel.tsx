import { CharacterEventHint } from "~/features/character-events/CharacterEventHint";
import { Link } from "react-router";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useTranslation } from "react-i18next";
import { WelcomeScreen } from "~/components/chat/WelcomeScreen";
import { InterruptedReplyNotice } from "./components/InterruptedReplyNotice";
import { ChatInput } from "./components/ChatInput";
import { ChatMessageList } from "./components/ChatMessageList";
import { useChat } from "./hooks/useChat";

export function ChatPanel() {
  const { t } = useTranslation();
  const {
    conversationId,
    targetMessage,
    browsing,
    hasOlder,
    hasNewer,
    character,
    attached,
    streamingCharacter,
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
    cancellation,
  } = useChat();
  const interrupted = error?.kind === "interrupted" && !historyError;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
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
          characterName={character?.name}
          avatar={character?.avatar}
          portrait={portrait}
          characterResponse={attached}
          streamingCharacter={streamingCharacter}
          streamingText={streamingText}
          streamingSegments={streamingSegments}
        />
      )}
      <ApiFeedback
        error={interrupted ? null : error}
        retry={Boolean(historyError)}
      />
      {cancellation && (
        <p role="status" className="mx-auto px-4 py-2 text-sm text-muted">
          {t(`chat.cancellation.${cancellation}`)}
        </p>
      )}
      {canRetry && !isResponding && !interrupted && (
        <button
          type="button"
          onClick={retryGeneration}
          className="mx-auto text-sm text-focus underline"
        >
          {t("chat.retryResponse")}
        </button>
      )}
      <CharacterEventHint busy={isGenerating || loading} />
      {interrupted && (
        <InterruptedReplyNotice
          canRetry={canRetry}
          busy={isResponding}
          onRetry={retryGeneration}
        />
      )}
      <ChatInput
        conversationId={conversationId}
        characterName={character?.name}
        isResponding={isResponding || Boolean(historyError)}
        loading={loading}
        onSend={sendMessage}
        onStop={stopGeneration}
        canStop={isGenerating}
        cancelling={cancellation === "pending"}
      />
    </div>
  );
}
