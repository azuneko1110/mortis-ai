import { useEffect, useRef, useState } from "react";
import { useNavigate, useRevalidator, useSearchParams } from "react-router";
import { useActionMutation } from "~/lib/api/useActionMutation";
import { mutate } from "~/lib/api/mutation.client";
import type { UiError } from "~/lib/api/types";
import { getMockResponse } from "../../chat/services/mockChatService";
import type { Conversation } from "../types/conversation";
import type { ChatMessage } from "../../chat/types/chat";

export function useConversationManager(
  conversations: Conversation[],
  ready: boolean,
) {
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const activeConversationId = search.get("conversation");
  const selected = useRef(activeConversationId);
  useEffect(() => {
    selected.current = activeConversationId;
  }, [activeConversationId]);
  const revalidator = useRevalidator();
  const mutation = useActionMutation();
  const [responding, setResponding] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, UiError>>({});
  const pending = useRef(new Map<string, AbortController>());
  const creating = useRef(false);
  const [creatingConversation, setCreatingConversation] = useState(false);
  const welcome = useRef<string | null>(null);
  useEffect(() => {
    const requests = pending.current;
    return () => {
      requests.forEach((request) => request.abort());
      requests.clear();
    };
  }, []);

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
      if (!result.ok) return null;
      await navigate(`/?conversation=${result.value.id}`);
      return result.value.id;
    } finally {
      creating.current = false;
      setCreatingConversation(false);
    }
  }
  function selectConversation(id: string) {
    void navigate(`/?conversation=${encodeURIComponent(id)}`);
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
    pending.current.delete(id);
    setResponding((items) => items.filter((item) => item !== id));
    if (selected.current === id) {
      const next = conversations.find((item) => item.id !== id);
      await navigate(next ? `/?conversation=${next.id}` : "/");
    }
    return true;
  }
  async function sendMessage(
    content: string,
    defaultTitle: string,
  ): Promise<boolean> {
    const origin = activeConversationId;
    const key = origin ?? "welcome";
    if (!ready || !content.trim() || pending.current.has(key)) return false;
    const controller = new AbortController();
    pending.current.set(key, controller);
    setErrors((items) => {
      const next = { ...items };
      delete next[key];
      return next;
    });
    let id = origin ?? welcome.current;
    let userSaved = false;
    try {
      if (!id) {
        const result = await mutate<Conversation>(
          {
            operation: "conversation.create",
            title: defaultTitle,
            characterId: null,
          },
          controller.signal,
        );
        if (!result.ok) {
          setErrors((items) => ({ ...items, [key]: result.error }));
          return false;
        }
        id = result.value.id;
        welcome.current = id;
      }
      if (id !== key) pending.current.set(id, controller);
      setResponding((items) => [...new Set([...items, id!])]);
      const user = await mutate<ChatMessage>(
        { operation: "message.create", id, content, role: "user" },
        controller.signal,
      );
      if (!user.ok) {
        setErrors((items) => ({ ...items, [key]: user.error }));
        return false;
      }
      const target = id; // Capture once; selection changes never change this ID.
      if (origin === null && selected.current === null)
        await navigate(`/?conversation=${target}`);
      else await revalidator.revalidate();
      welcome.current = null;
      userSaved = true;
      void (async () => {
        try {
          const reply = await getMockResponse(controller.signal);
          const saved = await mutate<ChatMessage>(
            {
              operation: "message.create",
              id: target,
              content: reply,
              role: "assistant",
            },
            controller.signal,
          );
          if (!saved.ok && !controller.signal.aborted)
            setErrors((items) => ({ ...items, [target]: saved.error }));
          if (!controller.signal.aborted) await revalidator.revalidate();
        } catch {
          /* Explicit cancellation on deletion/unmount never creates a reply. */
        } finally {
          if (pending.current.get(target) === controller)
            pending.current.delete(target);
          if (pending.current.get(key) === controller)
            pending.current.delete(key);
          setResponding((items) => items.filter((item) => item !== target));
        }
      })();
      return true;
    } finally {
      if (!userSaved) {
        if (pending.current.get(key) === controller)
          pending.current.delete(key);
        if (id && pending.current.get(id) === controller)
          pending.current.delete(id);
        setResponding((items) => items.filter((item) => item !== id));
      }
    }
  }
  return {
    conversations,
    activeConversationId,
    isReady: ready,
    responding,
    errors,
    error: mutation.error,
    busy: mutation.busy || creatingConversation,
    createConversation,
    selectConversation,
    renameConversation,
    deleteConversation,
    sendMessage,
  };
}
