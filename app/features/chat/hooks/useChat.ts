import { useTranslation } from "react-i18next";
import { useConversations } from "../../conversations/ConversationProvider";

export function useChat() {
  const { t } = useTranslation();
  const manager = useConversations();
  const id = manager.activeConversationId;
  return {
    conversationId: id,
    messages: manager.messages.filter(
      (message) => message.conversationId === id,
    ),
    isResponding:
      !manager.isReady || (id !== null && manager.responding.includes(id)),
    hasError: id !== null && manager.errors.includes(id),
    sendMessage: (content: string) =>
      manager.sendMessage(content, t("conversations.defaultTitle")),
  };
}
