import { useTranslation } from "react-i18next";
import { WelcomeScreen } from "~/components/chat/WelcomeScreen";
import { ChatInput } from "./components/ChatInput";
import { ChatMessageList } from "./components/ChatMessageList";
import { useChat } from "./hooks/useChat";

export function ChatPanel() {
  const { t } = useTranslation();
  const { conversationId, messages, isResponding, hasError, sendMessage } =
    useChat();
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {messages.length === 0 ? (
        <div
          role="region"
          aria-label={t("chat.empty")}
          className="flex min-h-0 flex-1 flex-col overflow-y-auto"
        >
          <WelcomeScreen />
        </div>
      ) : (
        <ChatMessageList
          key={conversationId}
          messages={messages}
          isResponding={isResponding}
        />
      )}
      {hasError && (
        <p role="alert" className="px-4 py-2 text-center text-sm text-ink">
          {t("chat.responseError")}
        </p>
      )}
      <ChatInput
        conversationId={conversationId}
        isResponding={isResponding}
        onSend={sendMessage}
      />
    </div>
  );
}
