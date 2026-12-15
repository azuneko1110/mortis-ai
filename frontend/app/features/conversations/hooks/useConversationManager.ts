import { isId } from "~/lib/api/models";
import { instantKey } from "~/lib/api/instant";
import type { Versions } from "../../character-state/model";
import { useLogout } from "~/lib/auth/LogoutProvider";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  useNavigate,
  useNavigation,
  useRevalidator,
  useSearchParams,
} from "react-router";
import { useActionMutation } from "~/lib/api/useActionMutation";
import type { UiError } from "~/lib/api/types";
import type { Conversation } from "../types/conversation";
import { chats } from "~/lib/api/navigation";
import { useNavigationPage } from "~/lib/api/useNavigationPage";
import { useGeneration } from "./useGeneration";

/**
 * Conversation membership and navigation: create, select, rename, delete and reset.
 * Streaming replies live in useGeneration; this hook only tells it which chats ended.
 */
export function useConversationManager(
  ownerId: string,
  first: ReturnType<typeof chats>,
  ready: boolean,
  availabilityError: UiError | null = null,
) {
  const page = useNavigationPage("conversations", first, chats);
  const loadedConversations = page.items;
  const [removedIds, setRemovedIds] = useState(() => new Set<string>());
  const retired = useRef(removedIds);
  const [activity, setActivity] = useState<Record<string, string>>({});
  function onActivity(id: string, updatedAt: string) {
    setActivity((previous) =>
      previous[id] && instantKey(previous[id]) >= instantKey(updatedAt)
        ? previous
        : { ...previous, [id]: updatedAt },
    );
  }
  const conversations = useMemo(() => {
    const visible = loadedConversations.filter(
      (chat) => !removedIds.has(chat.id),
    );
    let changed = false;
    const rows = visible.map((chat) => {
      const updatedAt = activity[chat.id];
      if (!updatedAt || instantKey(updatedAt) <= instantKey(chat.updatedAt))
        return chat;
      changed = true;
      return { ...chat, updatedAt };
    });
    return changed
      ? rows.sort(
          (a, b) =>
            instantKey(b.updatedAt).localeCompare(instantKey(a.updatedAt)) ||
            b.id.localeCompare(a.id),
        )
      : visible;
  }, [activity, loadedConversations, removedIds]);
  const navigation = useNavigation();
  const latestByCharacter = useMemo(() => {
    const latest = new Map<string, Conversation>();
    // Loaded pages include local stream activity. Cards also carry the latest ID beyond these pages.
    for (const conversation of conversations) {
      if (conversation.characterId && !latest.has(conversation.characterId))
        latest.set(conversation.characterId, conversation);
    }
    return latest;
  }, [conversations]);
  const navigate = useNavigate();
  const logout = useLogout();
  const generation = useGeneration({
    ready,
    conversations,
    retired,
    onActivity,
  });
  const isLive = generation.isLive;
  const [search] = useSearchParams();
  const activeConversationId = search.get("conversation");
  const selected = useRef(activeConversationId);
  useEffect(() => {
    selected.current = activeConversationId;
  }, [activeConversationId]);
  const revalidator = useRevalidator();
  const mutation = useActionMutation();
  const creating = useRef(false);
  const [creatingConversation, setCreatingConversation] = useState(false);

  async function createConversation(
    title: string,
    characterId: string,
  ): Promise<string | null> {
    if (!ready || creating.current) return null;
    creating.current = true;
    setCreatingConversation(true);
    try {
      const result = await mutation.submit<Conversation>({
        operation: "conversation.create",
        title,
        characterId,
      });
      if (!result.ok || retired.current.has(result.value.id)) return null;
      await navigate(`/?conversation=${result.value.id}`);
      return result.value.id;
    } finally {
      creating.current = false;
      setCreatingConversation(false);
    }
  }
  const resetChannel = useRef<BroadcastChannel | null>(null);
  async function resetCharacter(id: string, versions: Versions) {
    const result = await mutation.submit<string[]>({
      operation: "character.reset",
      id,
      versions,
    });
    if (!result.ok) return result;
    discardResetChats(id, result.value);
    resetChannel.current?.postMessage({
      characterId: id,
      removed: result.value,
    });
    return result;
  }
  function discardConversations(ids: string[]) {
    const removed = new Set(ids.filter((id) => !retired.current.has(id)));
    if (!removed.size) return;
    retired.current = new Set([...retired.current, ...removed]);
    setRemovedIds(retired.current);
    generation.discard(removed);
  }
  function discardResetChats(characterId: string, ids: string[]) {
    discardConversations(ids);
    const destination = new URLSearchParams(navigation.location?.search).get(
      "conversation",
    );
    if (
      (selected.current && ids.includes(selected.current)) ||
      (destination && ids.includes(destination))
    )
      void navigate(`/characters/${characterId}`, { replace: true });
  }
  const onRemoteReset = useEffectEvent((event: MessageEvent) => {
    if (!isLive()) return;
    const info = event.data;
    if (
      !info ||
      !isId(info.characterId) ||
      !Array.isArray(info.removed) ||
      !info.removed.every(isId)
    )
      return;
    discardResetChats(info.characterId, info.removed);
    void revalidator.revalidate();
  });
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(`mortis:character-reset:${ownerId}`);
    resetChannel.current = channel;
    channel.onmessage = onRemoteReset;
    return () => {
      resetChannel.current = null;
      channel.close();
    };
  }, [ownerId]);
  function selectConversation(id: string) {
    if (retired.current.has(id)) return Promise.resolve();
    return navigate(`/?conversation=${encodeURIComponent(id)}`);
  }
  async function renameConversation(id: string, title: string) {
    const result = await mutation.submit<Conversation>({
      operation: "conversation.rename",
      id,
      title,
    });
    return result.ok;
  }
  async function deleteConversation(id: string) {
    const result = await mutation.submit<null>({
      operation: "conversation.delete",
      id,
    });
    if (!result.ok) return false;
    generation.release(id);
    if (selected.current === id) {
      const next = conversations.find((item) => item.id !== id);
      await navigate(next ? `/?conversation=${next.id}` : "/characters");
    }
    return true;
  }
  return {
    conversations,
    latestByCharacter,
    page,
    imagesEnabled: first.imagesEnabled,
    availabilityError,
    cancellations: generation.cancellations,
    activeConversationId,
    isReady: ready,
    responding: generation.responding,
    streams: generation.streams,
    retryable: generation.retryable,
    retryGeneration: generation.retryGeneration,
    stopGeneration: generation.stopGeneration,
    errors: generation.errors,
    error: mutation.error,
    busy: mutation.busy || creatingConversation || !!logout?.busy,
    createConversation,
    selectConversation,
    discardConversations,
    resetCharacter,
    renameConversation,
    deleteConversation,
    sendMessage: generation.sendMessage,
  };
}
