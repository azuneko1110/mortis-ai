import { useEffect, useRef, useState, type RefObject } from "react";
import { useRevalidator } from "react-router";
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
import type { UiError } from "~/lib/api/types";
import {
  generate,
  cancelGeneration,
  GenerationError,
} from "../../chat/streaming/generation";
import type { Conversation } from "../types/conversation";
import type { ChatMessage } from "../../chat/types/chat";

export interface GenerationStream {
  requestId: string;
  text: string;
  segments?: readonly DisplaySegment[];
  mode?: PresentationMode;
  user?: ChatMessage;
  assistant?: ChatMessage;
}
export type Cancellation = "pending" | "acknowledged" | "failed";

/**
 * Streamed replies per conversation: sending, live stream text, stop and retry, and
 * the per-conversation errors they produce. Conversation membership (which chats
 * still exist) stays with the caller, which passes the retired IDs in.
 */
export function useGeneration({
  ready,
  conversations,
  retired,
  onActivity,
}: {
  ready: boolean;
  conversations: Conversation[];
  retired: RefObject<Set<string>>;
  onActivity: (id: string, updatedAt: string) => void;
}) {
  const { token: csrfToken } = useCsrf();
  const session = useProtectedSession();
  const accountSignal = session?.signal;
  const registerCleanup = session?.register;
  const registerStreamCleanup = session?.registerStreamCleanup;
  const logout = useLogout();
  const revalidator = useRevalidator();
  const alive = useRef(true);
  const isLive = () => alive.current && !accountSignal?.aborted;
  const stopping = useRef(new Set<string>());
  const [cancellations, setCancellations] = useState<
    Record<string, Cancellation>
  >({});
  const [retryable, setRetryable] = useState<string[]>([]);
  const [responding, setResponding] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, UiError>>({});
  const [streams, setStreams] = useState<Record<string, GenerationStream>>({});
  const tokens = useRef(
    new Map<
      string,
      {
        requestId: string;
        content: string;
        confession: boolean;
        imageIds: string[];
      }
    >(),
  );
  const pending = useRef(new Map<string, AbortController>());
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

  /** Forgets every generation trace of conversations that no longer exist. */
  function discard(removed: ReadonlySet<string>) {
    for (const chat of removed) {
      pending.current.get(chat)?.abort();
      pending.current.delete(chat);
      stopping.current.delete(chat);
      tokens.current.delete(chat);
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
  /** Ends generation for a conversation the user deleted. */
  function release(id: string) {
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
    target: string,
    confession = false,
    imageIds: readonly string[] = [],
  ): Promise<boolean> {
    if (
      !isLive() ||
      logout?.busy ||
      !ready ||
      (!content.trim() && imageIds.length === 0) ||
      retired.current.has(target) ||
      pending.current.has(target) ||
      stopping.current.has(target)
    )
      return false;
    if (!csrfToken) {
      setErrors((items) => ({ ...items, [target]: { kind: "csrfInvalid" } }));
      return false;
    }
    const controller = new AbortController();
    const signal = accountSignal
      ? AbortSignal.any([controller.signal, accountSignal])
      : controller.signal;
    pending.current.set(target, controller);
    setCancellations((items) => {
      const next = { ...items };
      delete next[target];
      return next;
    });
    setErrors((items) => {
      const next = { ...items };
      delete next[target];
      return next;
    });
    let compatibilityParser: LegacyReplyStream | undefined;
    let mode: PresentationMode | undefined;
    const spans: BodySpan[] = [];
    const committed: DisplaySegment[] = [];
    let stable = 0;
    let raw = "";
    let frame: number | undefined;
    const targetCharacter = conversations.find(
      (item) => item.id === target,
    )?.characterId;
    const previous = tokens.current.get(target);
    // A retry keeps its request and confession flag; the server reuses the decided outcome.
    const token =
      previous?.content === content.trim() &&
      previous.confession === confession &&
      previous.imageIds.join() === imageIds.join()
        ? previous
        : {
            requestId: crypto.randomUUID(),
            content: content.trim(),
            confession,
            imageIds: [...imageIds],
          };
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
    const refreshHistory = async () => {
      try {
        await revalidator.revalidate();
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
                onActivity(target, event.user.createdAt);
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
                onActivity(target, event.assistant.createdAt);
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
                  [target]: { kind: event.code },
                }));
                await refreshHistory();
              }
            },
            csrfToken,
            token.confession,
            token.imageIds,
          );
        } catch (error) {
          if (isLive() && !signal.aborted)
            setErrors((items) => ({
              ...items,
              [target]: {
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
      void sendMessage(token.content, id, token.confession, token.imageIds);
  }
  return {
    isLive,
    streams,
    responding,
    retryable,
    errors,
    cancellations,
    sendMessage,
    stopGeneration,
    retryGeneration,
    discard,
    release,
  };
}
