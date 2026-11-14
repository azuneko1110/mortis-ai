import { useTranslation } from "react-i18next";
import { useRouteLoaderData, useNavigation } from "react-router";
import type { loader } from "~/routes/home";
import { useConversations } from "../../conversations/ConversationProvider";
import { useCharacters } from "../../characters/CharacterProvider";
export function useChat() {
  const navigation = useNavigation();
  const { t } = useTranslation();
  const manager = useConversations();
  const history = useRouteLoaderData<typeof loader>("routes/home");
  const id = history?.conversationId ?? null;
  const characters = useCharacters();
  const characterId = manager.conversations.find(
    (item) => item.id === id,
  )?.characterId;
  return {
    conversationId: id,
    character: characterId ? characters.getCharacter(characterId) : undefined,
    messages: history?.messages ?? [],
    isResponding:
      !manager.isReady || (id !== null && manager.responding.includes(id)),
    error: history?.error ?? manager.errors[id ?? "welcome"],
    loading: navigation.state !== "idle" || manager.busy,
    historyError: history?.error,
    sendMessage: (content: string) =>
      manager.sendMessage(content, t("conversations.defaultTitle")),
  };
}
