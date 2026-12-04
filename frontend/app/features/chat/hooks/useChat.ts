import { useEffect, useEffectEvent, useMemo } from "react";
import { portraitSources } from "../../portraits/model";
import { useTranslation } from "react-i18next";
import { useLoaderData, useNavigation, useNavigate } from "react-router";
import type { loader } from "~/routes/home";
import { useConversations } from "../../conversations/ConversationProvider";
import { useCharacters } from "../../characters/CharacterProvider";
export function useChat() {
  const navigation = useNavigation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const manager = useConversations();
  const history = useLoaderData<typeof loader>();
  const id = history.conversationId;
  const missing = history.conversationMissing;
  const discardMissing = useEffectEvent((missingId: string) =>
    manager.discardConversations([missingId]),
  );
  useEffect(() => {
    if (missing) discardMissing(id);
  }, [missing, id]);
  const characters = useCharacters();
  const characterId =
    history.characterId !== undefined
      ? history.characterId
      : manager.conversations.find((item) => item.id === id)?.characterId;
  const stream = !missing ? manager.streams[id] : undefined;
  const portraitAlt = t("portraits.avatarAlt", {
    name: characterId
      ? (characters.getCharacter(characterId)?.name ?? "")
      : t("app.name"),
  });
  // Stable identity lets memoized messages skip re-rendering while a reply streams.
  const portrait = useMemo(
    () => ({ sources: portraitSources(history.portraits), alt: portraitAlt }),
    [history.portraits, portraitAlt],
  );
  const messages = [...history.messages];
  for (const confirmed of [stream?.user, stream?.assistant])
    if (confirmed && !messages.some((item) => item.id === confirmed.id))
      messages.push(confirmed);
  return {
    conversationId: id,
    targetMessage: history.target,
    browsing: history.browsing,
    hasOlder: history.hasOlder,
    hasNewer: history.hasNewer,
    character: characterId ? characters.getCharacter(characterId) : undefined,
    portrait,
    messages,
    isGenerating: !missing && manager.responding.includes(id),
    cancellation: !missing ? manager.cancellations[id] : undefined,
    canRetry: Boolean(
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
      manager.stopGeneration(id);
    },
    retryGeneration: () => {
      manager.retryGeneration(id);
    },
    isResponding: !manager.isReady || manager.responding.includes(id),
    error: history.error ?? manager.errors[id],
    loading: navigation.state !== "idle" || manager.busy,
    historyError: history.error,
    sendMessage: async (content: string, confession = false) => {
      if (missing) return false;
      if (history.browsing) await navigate(`/?conversation=${id}`);
      return manager.sendMessage(content, id, confession);
    },
  };
}
