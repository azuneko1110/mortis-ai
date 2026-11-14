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
    character,
    messages,
    isResponding,
    error,
    historyError,
    loading,
    sendMessage,
  } = useChat();
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {character && (
        <section
          aria-label={t("characters.chatHeader")}
          className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3 sm:px-8"
        >
          <CharacterAvatar avatar={character.avatar} />
          <p className="min-w-0 truncate text-sm font-medium">
            {character.name}
          </p>
        </section>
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
          isResponding={isResponding}
          avatar={character?.avatar}
        />
      )}
      <ApiFeedback error={error} retry={Boolean(historyError)} />
      <ChatInput
        conversationId={conversationId}
        isResponding={isResponding || Boolean(historyError)}
        loading={loading}
        onSend={sendMessage}
      />
    </div>
  );
}
