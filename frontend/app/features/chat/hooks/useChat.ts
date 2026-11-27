import { useEffect, useEffectEvent } from "react";
import { portraitSources } from "../../portraits/model";
import { useTranslation } from "react-i18next";
import { useRouteLoaderData, useNavigation, useNavigate } from "react-router";
import type { loader } from "~/routes/home";
import { useConversations } from "../../conversations/ConversationProvider";
import { useCharacters } from "../../characters/CharacterProvider";
export function useChat() {
  const navigation = useNavigation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const manager = useConversations();
  const history = useRouteLoaderData<typeof loader>("routes/home");
  const id = history?.conversationId ?? null;
  const missing = history?.conversationMissing === true;
  const discardMissing = useEffectEvent((missingId: string) =>
    manager.discardConversations([missingId]),
  );
  useEffect(() => {
    if (missing && id) discardMissing(id);
  }, [missing, id]);
  const characters = useCharacters();
  const characterId =
    history?.characterId !== undefined
      ? history.characterId
      : manager.conversations.find((item) => item.id === id)?.characterId;
  const stream = id && !missing ? manager.streams[id] : undefined;
  const messages = [...(history?.messages ?? [])];
  for (const confirmed of [stream?.user, stream?.assistant])
    if (confirmed && !messages.some((item) => item.id === confirmed.id))
      messages.push(confirmed);
  return {
    conversationId: id,
    targetMessage: history?.target,
    browsing: history?.browsing ?? false,
    hasOlder: history?.hasOlder ?? false,
    hasNewer: history?.hasNewer ?? false,
    character: characterId ? characters.getCharacter(characterId) : undefined,
    portrait: {
      sources: portraitSources(history?.portraits),
      alt: t("portraits.avatarAlt", {
        name: characterId
          ? (characters.getCharacter(characterId)?.name ?? "")
          : t("app.name"),
      }),
    },
    messages,
    isGenerating: Boolean(!missing && id && manager.responding.includes(id)),
    cancellation: !missing && id ? manager.cancellations[id] : undefined,
    canRetry: Boolean(
      id &&
      !missing &&
      manager.retryable.includes(id) &&
      manager.cancellations[id] !== "pending",
    ),
    attached: Boolean(characterId),
    streamingCharacter: stream?.mode
      ? stream.mode === "character"
      : Boolean(characterId),
    streamingText: stream?.text ?? "",
    streamingSegments: stream?.segments ?? [],
    stopGeneration: () => {
      if (id) manager.stopGeneration(id);
    },
    retryGeneration: () => {
      if (id) manager.retryGeneration(id);
    },
    isResponding:
      !manager.isReady || (id !== null && manager.responding.includes(id)),
    error: history?.error ?? manager.errors[id ?? "welcome"],
    loading: navigation.state !== "idle" || manager.busy,
    historyError: history?.error,
    sendMessage: async (content: string) => {
      if (missing) return false;
      if (id && history?.browsing) await navigate(`/?conversation=${id}`);
      return manager.sendMessage(content, t("conversations.defaultTitle"));
    },
  };
}
