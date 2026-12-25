import { useContext, useEffect, useEffectEvent, useMemo } from "react";
import { portraitSources } from "../../portraits/model";
import { useTranslation } from "react-i18next";
import { useLoaderData, useNavigation, useNavigate } from "react-router";
import type { loader } from "~/routes/home";
import { useConversations } from "../../conversations/ConversationProvider";
import { useCharacters } from "../../characters/CharacterProvider";
import { useIsGuest } from "~/lib/auth/account";
import { ChatWindowContext } from "../ChatWindowProvider";

export function useChat() {
  const navigation = useNavigation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const guest = useIsGuest();
  const manager = useConversations();
  const history = useLoaderData<typeof loader>();
  const id = history.conversationId;
  const activeStream = manager.streams[id];
  const {
    window,
    portraits,
    error: historyError,
  } = useContext(ChatWindowContext);
  const missing =
    history.conversationMissing ||
    (!history.browsing && historyError?.kind === "notFound");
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
  const stream = !missing && !history.browsing ? activeStream : undefined;
  const portraitAlt = t("portraits.avatarAlt", {
    name: characterId
      ? (characters.getCharacter(characterId)?.name ?? "")
      : t("app.name"),
  });
  // Stable identity lets memoized messages skip re-rendering while a reply streams.
  const portrait = useMemo(
    () => ({ sources: portraitSources(portraits), alt: portraitAlt }),
    [portraits, portraitAlt],
  );
  return {
    conversationId: id,
    imagesEnabled: manager.imagesEnabled && !guest,
    targetMessage: history.target,
    browsing: history.browsing,
    hasOlder: window.hasOlder,
    firstMessageId: window.messages[0]?.id,
    lastMessageId: window.messages.at(-1)?.id,
    hasNewer: window.hasNewer,
    character: characterId ? characters.getCharacter(characterId) : undefined,
    portrait,
    portraits,
    messages: missing ? [] : window.messages,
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
    error: historyError ?? manager.errors[id],
    loading: navigation.state !== "idle" || manager.busy,
    historyError,
    sendMessage: async (
      content: string,
      confession = false,
      imageIds: readonly string[] = [],
    ) => {
      if (missing) return false;
      if (history.browsing) await navigate(`/?conversation=${id}`);
      return manager.sendMessage(content, id, confession, imageIds);
    },
  };
}
