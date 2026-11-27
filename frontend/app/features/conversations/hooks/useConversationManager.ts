import { isId } from "~/lib/api/models";
import type { Versions } from "../../character-state/model";
import {
  displaySegments,
  type BodySpan,
  type PresentationMode,
  type DisplaySegment,
} from "../../chat/expression/presentation";
import { LegacyReplyStream } from "../../chat/expression/blocks";
import { notifyCompletedTurn } from "~/features/character-state/progressionRefresh";
import { useCsrf } from "~/lib/auth/CsrfForm";
import { useProtectedSession } from "~/lib/auth/ProtectedSession";
import { useLogout } from "~/lib/auth/LogoutProvider";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  useNavigate,
  useNavigation,
  useRevalidator,
  useSearchParams,
  useLocation,
} from "react-router";
import { useActionMutation } from "~/lib/api/useActionMutation";
import { mutate } from "~/lib/api/mutation.client";
import type { UiError } from "~/lib/api/types";
import {
  generate,
  cancelGeneration,
  GenerationError,
} from "../../chat/streaming/generation";
import type { Conversation } from "../types/conversation";
import type { ChatMessage } from "../../chat/types/chat";

export function useConversationManager(
  ownerId: string,
  loadedConversations: Conversation[],
  ready: boolean,
  availabilityError: UiError | null = null,
) {
  const [removedIds, setRemovedIds] = useState(() => new Set<string>());
  const retired = useRef(removedIds);
  const conversations = useMemo(
    () => loadedConversations.filter((chat) => !removedIds.has(chat.id)),
    [loadedConversations, removedIds],
  );
  const navigation = useNavigation();
  const latestByCharacter = useMemo(() => {
    const latest = new Map<string, Conversation>();
    // The owner-scoped API returns every eligible conversation ordered by
    // updatedAt DESC, id DESC. Preserve its microsecond precision and tie-breaker.
    for (const conversation of conversations) {
      if (conversation.characterId && !latest.has(conversation.characterId))
        latest.set(conversation.characterId, conversation);
    }
    return latest;
  }, [conversations]);
  const navigate = useNavigate();
  const { token: csrfToken } = useCsrf();
  const session = useProtectedSession();
  const accountSignal = session?.signal;
  const registerCleanup = session?.register;
  const registerStreamCleanup = session?.registerStreamCleanup;
  const logout = useLogout();
  const alive = useRef(true);
  const isLive = () => alive.current && !accountSignal?.aborted;
  const stopping = useRef(new Set<string>());
  const [cancellations, setCancellations] = useState<
    Record<string, "pending" | "acknowledged" | "failed">
  >({});
  const location = useLocation();
  const currentPath = useRef(location.pathname);
  useEffect(() => {
    currentPath.current = location.pathname;
  }, [location.pathname]);
  const [search] = useSearchParams();
  const activeConversationId = search.get("conversation");
  const selected = useRef(activeConversationId);
  useEffect(() => {
    selected.current = activeConversationId;
  }, [activeConversationId]);
  const revalidator = useRevalidator();
  const mutation = useActionMutation();
  const [retryable, setRetryable] = useState<string[]>([]);
  const [responding, setResponding] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, UiError>>({});
  const [streams, setStreams] = useState<
    Record<
      string,
      {
        requestId: string;
        text: string;
        segments?: readonly DisplaySegment[];
        mode?: PresentationMode;
        user?: ChatMessage;
        assistant?: ChatMessage;
      }
    >
  >({});
  const tokens = useRef(
    new Map<string, { requestId: string; content: string }>(),
  );
  const pending = useRef(new Map<string, AbortController>());
  const creating = useRef(false);
  const [creatingConversation, setCreatingConversation] = useState(false);
  const welcome = useRef<string | null>(null);
  useEffect(() => {
    alive.current = true;
    const requests = pending.current;
    const retryTokens = tokens.current;
    const stops = stopping.current;
    const cleanup = () => {
      alive.current = false;
      requests.forEach((request) => request.abort());
      requests.clear();
      retryTokens.clear();
      stops.clear();
      welcome.current = null;
    };
    const unregister = registerCleanup?.(cleanup);
    const unregisterStream = registerStreamCleanup?.(() => {
      requests.forEach((request) => request.abort());
      requests.clear();
      if (alive.current) setResponding([]);
      if (alive.current)
        setStreams((items) =>
          Object.fromEntries(
            Object.entries(items).map(([id, item]) => [
              id,
              { ...item, text: "", segments: [] },
            ]),
          ),
        );
    });
    return () => {
      unregister?.();
      unregisterStream?.();
      cleanup();
    };
  }, [registerCleanup, registerStreamCleanup]);

  async function createConversation(
    title: string,
    characterId: string | null = null,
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
    for (const chat of removed) {
      pending.current.get(chat)?.abort();
      pending.current.delete(chat);
      stopping.current.delete(chat);
      tokens.current.delete(chat);
      if (welcome.current === chat) welcome.current = null;
    }
    const retain = <T>(items: Record<string, T>) =>
      Object.fromEntries(
        Object.entries(items).filter(([chat]) => !removed.has(chat)),
      );
    setStreams(retain);
    setErrors(retain);
    setCancellations(retain);
    setRetryable((items) => items.filter((chat) => !removed.has(chat)));
    setResponding((items) => items.filter((chat) => !removed.has(chat)));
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
    pending.current.get(id)?.abort();
    tokens.current.delete(id);
    setRetryable((items) => items.filter((item) => item !== id));
    setStreams((items) => {
      const next = { ...items };
      delete next[id];
      return next;
    });
    pending.current.delete(id);
    setResponding((items) => items.filter((item) => item !== id));
    if (selected.current === id) {
      const next = conversations.find((item) => item.id !== id);
      await navigate(next ? `/?conversation=${next.id}` : "/");
    }
    return true;
  }
  function stopGeneration(id: string) {
    if (!isLive() || logout?.busy || stopping.current.has(id)) return;
    const generation = tokens.current.get(id);
    if (!generation) return;
    stopping.current.add(id);
    setCancellations((items) => ({ ...items, [id]: "pending" }));
    setErrors((items) => ({ ...items, [id]: { kind: "cancelled" } }));
    // Local abort and remote acknowledgement are separate outcomes.
    pending.current.get(id)?.abort();
    setStreams((items) => {
      const next = { ...items };
      if (next[id]) next[id] = { ...next[id], text: "", segments: [] };
      return next;
    });
    void cancelGeneration(
      id,
      generation.requestId,
      csrfToken ?? "",
      accountSignal,
    )
      .then(() => {
        if (isLive() && !retired.current.has(id))
          setCancellations((items) => ({ ...items, [id]: "acknowledged" }));
      })
      .catch((error) => {
        if (!isLive() || retired.current.has(id)) return;
        setCancellations((items) => ({ ...items, [id]: "failed" }));
        setErrors((items) => ({
          ...items,
          [id]: {
            kind: error instanceof GenerationError ? error.kind : "network",
          },
        }));
      })
      .finally(() => {
        stopping.current.delete(id);
      });
  }
  async function sendMessage(
    content: string,
    defaultTitle: string,
    forcedId?: string,
  ): Promise<boolean> {
    const origin = forcedId ?? activeConversationId;
    const key = origin ?? "welcome";
    if (
      !isLive() ||
      logout?.busy ||
      !ready ||
      !content.trim() ||
      retired.current.has(key) ||
      pending.current.has(key) ||
      (origin && stopping.current.has(origin))
    )
      return false;
    if (!csrfToken) {
      setErrors((items) => ({ ...items, [key]: { kind: "csrfInvalid" } }));
      return false;
    }
    const controller = new AbortController();
    const signal = accountSignal
      ? AbortSignal.any([controller.signal, accountSignal])
      : controller.signal;
    pending.current.set(key, controller);
    setCancellations((items) => {
      const next = { ...items };
      delete next[key];
      return next;
    });
    setErrors((items) => {
      const next = { ...items };
      delete next[key];
      return next;
    });
    let id = origin ?? welcome.current;
    if (!id) {
      const result = await mutate<Conversation>(
        {
          operation: "conversation.create",
          title: defaultTitle,
          characterId: null,
        },
        signal,
        csrfToken,
      );
      if (!isLive() || signal.aborted) return false;
      if (!result.ok) {
        pending.current.delete(key);
        setErrors((items) => ({ ...items, [key]: result.error }));
        return false;
      }
      id = result.value.id;
      welcome.current = id;
    }
    let compatibilityParser: LegacyReplyStream | undefined;
    let mode: PresentationMode | undefined;
    const spans: BodySpan[] = [];
    const committed: DisplaySegment[] = [];
    let stable = 0;
    let raw = "";
    let frame: number | undefined;
    const target = id;
    const targetCharacter = conversations.find(
      (item) => item.id === target,
    )?.characterId;
    pending.current.set(target, controller);
    const previous = tokens.current.get(target);
    const token =
      previous?.content === content.trim()
        ? previous
        : { requestId: crypto.randomUUID(), content: content.trim() };
    tokens.current.set(target, token);
    setResponding((items) => [...new Set([...items, target])]);
    setStreams((items) => ({
      ...items,
      [target]: { requestId: token.requestId, text: "" },
    }));
    const publish = () => {
      frame = undefined;
      if (
        !isLive() ||
        signal.aborted ||
        pending.current.get(target) !== controller
      )
        return;
      const text = raw;
      let segments: readonly DisplaySegment[];
      if (mode) {
        committed.push(
          ...displaySegments(text, spans.slice(committed.length, stable)),
        );
        segments = committed.concat(displaySegments(text, spans.slice(stable)));
      } else {
        segments = compatibilityParser!.preview(text, !!targetCharacter);
      }
      setStreams((items) => ({
        ...items,
        [target]: {
          ...items[target],
          requestId: token.requestId,
          text,
          segments,
          mode,
        },
      }));
    };
    // The router owns loader ordering. Late reads never write to the stream and a
    // failed read leaves the confirmed DTOs available until the next reconciliation.
    const refreshHistory = async (open = false) => {
      try {
        if (open) {
          await navigate(`/?conversation=${target}`);
          if (isLive() && welcome.current === target) welcome.current = null;
        } else await revalidator.revalidate();
      } catch {
        // A route error is independent of the generation outcome.
      }
    };
    return new Promise<boolean>((resolve) => {
      let saved = false,
        settled = false;
      const acknowledge = (value: boolean) => {
        if (!settled) {
          settled = true;
          resolve(value);
        }
      };
      void (async () => {
        try {
          await generate(
            target,
            token.requestId,
            token.content,
            signal,
            async (event) => {
              if (
                !isLive() ||
                signal.aborted ||
                pending.current.get(target) !== controller
              )
                return;
              if (event.event === "started") {
                saved = true;
                mode = event.mode;
                if (!mode) compatibilityParser = new LegacyReplyStream();
                setRetryable((items) => [...new Set([...items, target])]);
                setStreams((items) => ({
                  ...items,
                  [target]: {
                    ...items[target],
                    requestId: token.requestId,
                    text: items[target]?.text ?? "",
                    user: event.user,
                    mode,
                  },
                }));
                acknowledge(true);
                const open =
                  origin === null &&
                  selected.current === null &&
                  currentPath.current === "/";
                if (!open && welcome.current === target) welcome.current = null;
                void refreshHistory(open);
              } else if (event.event === "delta") {
                raw += event.text;
                if (event.patch) {
                  stable = event.patch.stable;
                  spans.splice(
                    event.patch.from,
                    spans.length - event.patch.from,
                    ...event.patch.segments,
                  );
                } else if (compatibilityParser) {
                  compatibilityParser.push(event.text);
                }
                if (!mode) publish();
                else if (frame === undefined)
                  frame = requestAnimationFrame(publish);
              } else if (event.event === "completed") {
                if (frame !== undefined) cancelAnimationFrame(frame);
                frame = undefined;
                if (targetCharacter)
                  notifyCompletedTurn({
                    characterId: targetCharacter,
                    requestId: token.requestId,
                    scope: accountSignal,
                  });
                setStreams((items) => ({
                  ...items,
                  [target]: {
                    ...items[target],
                    requestId: token.requestId,
                    text: "",
                    assistant: event.assistant,
                  },
                }));
                tokens.current.delete(target);
                setRetryable((items) =>
                  items.filter((item) => item !== target),
                );
                await refreshHistory();
              } else {
                if (
                  [
                    "stale",
                    "unauthenticated",
                    "forbidden",
                    "csrfInvalid",
                  ].includes(event.code)
                )
                  setRetryable((items) =>
                    items.filter((item) => item !== target),
                  );
                setErrors((items) => ({
                  ...items,
                  [saved ? target : key]: { kind: event.code },
                }));
                await refreshHistory();
              }
            },
            csrfToken,
          );
        } catch (error) {
          if (isLive() && !signal.aborted)
            setErrors((items) => ({
              ...items,
              [saved ? target : key]: {
                kind:
                  error instanceof GenerationError ? error.kind : "interrupted",
              },
            }));
          if (
            error instanceof GenerationError &&
            ["unauthenticated", "forbidden", "csrfInvalid"].includes(error.kind)
          ) {
            tokens.current.delete(target);
            if (isLive())
              setRetryable((items) => items.filter((item) => item !== target));
          }
          if (isLive() && !signal.aborted) await refreshHistory();
        } finally {
          if (frame !== undefined) cancelAnimationFrame(frame);
          acknowledge(saved && isLive());
          if (pending.current.get(key) === controller)
            pending.current.delete(key);
          if (pending.current.get(target) === controller)
            pending.current.delete(target);
          if (isLive() && !pending.current.has(target)) {
            setResponding((items) => items.filter((item) => item !== target));
            // Retain the last confirmed DTOs until reads recover; merge by backend ID.
            setStreams((items) => {
              const next = { ...items };
              if (next[target]) next[target] = { ...next[target], text: "" };
              return next;
            });
          }
        }
      })();
    });
  }
  function retryGeneration(id: string) {
    const token = tokens.current.get(id);
    if (token && isLive() && !stopping.current.has(id))
      void sendMessage(token.content, "", id);
  }
  return {
    conversations,
    latestByCharacter,
    availabilityError,
    cancellations,
    activeConversationId,
    isReady: ready,
    responding,
    streams,
    retryable,
    retryGeneration,
    stopGeneration,
    errors,
    error: mutation.error,
    busy: mutation.busy || creatingConversation || !!logout?.busy,
    createConversation,
    selectConversation,
    discardConversations,
    resetCharacter,
    renameConversation,
    deleteConversation,
    sendMessage,
  };
}
