import { Link } from "react-router";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useTranslation } from "react-i18next";
import { InterruptedReplyNotice } from "./components/InterruptedReplyNotice";
import { ChatWelcome } from "./components/ChatWelcome";
import { ChatInput } from "./components/ChatInput";
import { ChatMessageList } from "./components/ChatMessageList";
import { GuestQuota } from "~/features/guest/GuestQuota";
import { useChat } from "./hooks/useChat";
import { useLoaderData } from "react-router";
import type { loader } from "~/routes/home";
import { useChatStyle } from "./style/ChatStyleProvider";
import { StagePortrait } from "./components/StagePortrait";
import { useCharacterMood } from "~/features/character-state/useCharacterMood";
import { confessionOption } from "~/features/character-state/model";
import { stagePortraitSources } from "~/features/portraits/model";

export function ChatPanel() {
  const { t } = useTranslation();
  const {
    conversationId,
    imagesEnabled,
    targetMessage,
    browsing,
    firstMessageId,
    lastMessageId,
    hasOlder,
    hasNewer,
    character,
    attached,
    streamingCharacter,
    portrait,
    portraits,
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
  const history = useLoaderData<typeof loader>();
  const state = useCharacterMood(history.characterId, history.state);
  const stage = useChatStyle().style === "VISUAL_NOVEL" && character;
  const column = (
    <div
      className={`${stage ? "stage-story" : ""} flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden`}
    >
      {conversationId && (hasOlder || hasNewer || browsing) && (
        <nav
          aria-label={t("chat.history")}
          className="flex flex-wrap justify-center gap-4 px-4 py-2 text-sm text-link"
        >
          {hasOlder && firstMessageId && (
            <Link
              to={`/?conversation=${conversationId}&before=${firstMessageId}`}
            >
              {t("archive.older")}
            </Link>
          )}
          {hasNewer && lastMessageId && (
            <Link
              to={`/?conversation=${conversationId}&after=${lastMessageId}`}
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
          {character && !browsing && !error && (
            <ChatWelcome
              character={character}
              portrait={portrait}
              disabled={isResponding || loading}
              onSend={(content) => void sendMessage(content)}
            />
          )}
        </div>
      ) : (
        <ChatMessageList
          key={conversationId}
          messages={messages}
          targetMessage={targetMessage}
          browsing={browsing}
          isResponding={isGenerating && !browsing}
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
          className="mx-auto text-sm text-link underline"
        >
          {t("chat.retryResponse")}
        </button>
      )}
      {interrupted && (
        <InterruptedReplyNotice
          canRetry={canRetry}
          busy={isResponding}
          onRetry={retryGeneration}
        />
      )}
      <GuestQuota generating={isGenerating} />
      <ChatInput
        imagesEnabled={imagesEnabled}
        conversationId={conversationId}
        characterName={character?.name}
        isResponding={isResponding || Boolean(historyError)}
        loading={loading}
        onSend={sendMessage}
        confession={
          character && state?.characterId === character.id
            ? confessionOption(state)
            : "hidden"
        }
        confessionAvailableAt={state?.romance.confessionAvailableAt ?? null}
        onStop={stopGeneration}
        canStop={isGenerating}
        cancelling={cancellation === "pending"}
      />
    </div>
  );
  return (
    <div
      className={
        stage ? "stage-layout flex min-h-0 flex-1 overflow-hidden" : "contents"
      }
    >
      {stage && (
        <StagePortrait
          name={character.name}
          avatar={character.avatar}
          sources={stagePortraitSources(portraits, state?.emotion.mood)}
          state={state}
        />
      )}
      {column}
    </div>
  );
}
