import { useTranslation } from "react-i18next";
import { useConversations } from "../../conversations/ConversationProvider";
import { useCharacters } from "../../characters/CharacterProvider";

export function useChat() {
  const { t } = useTranslation();
  const manager = useConversations();
  const id = manager.activeConversationId;
  const characters = useCharacters();
  const characterId = manager.conversations.find(
    (item) => item.id === id,
  )?.characterId;
  return {
    conversationId: id,
    character: characterId ? characters.getCharacter(characterId) : undefined,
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
