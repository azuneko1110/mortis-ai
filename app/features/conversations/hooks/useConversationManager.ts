import { useCallback, useEffect, useReducer, useRef } from "react";
import { getMockResponse } from "../../chat/services/mockChatService";
import type { ChatMessage } from "../../chat/types/chat";
import type { Conversation } from "../types/conversation";
import {
  conversationReducer,
  emptyConversationState,
  type ConversationAction,
} from "../state/conversationState";
import {
  readConversationStorage,
  writeConversationStorage,
} from "../services/conversationStorage";

interface Store {
  data: typeof emptyConversationState;
  isReady: boolean;
  responding: string[];
  errors: string[];
}
type Action =
  | ConversationAction
  | { type: "pending"; id: string }
  | { type: "settled"; id: string; failed: boolean };
const initialStore: Store = {
  data: emptyConversationState,
  isReady: false,
  responding: [],
  errors: [],
};
function reducer(store: Store, action: Action): Store {
  if (action.type === "pending")
    return {
      ...store,
      responding: [...store.responding, action.id],
      errors: store.errors.filter((id) => id !== action.id),
    };
  if (action.type === "settled")
    return {
      ...store,
      responding: store.responding.filter((id) => id !== action.id),
      errors: action.failed ? [...store.errors, action.id] : store.errors,
    };
  const data = conversationReducer(store.data, action);
  return {
    ...store,
    data,
    isReady: store.isReady || action.type === "restore",
    ...(action.type === "delete"
      ? {
          responding: store.responding.filter((id) => id !== action.id),
          errors: store.errors.filter((id) => id !== action.id),
        }
      : {}),
  };
}

export function useConversationManager() {
  const [store, dispatch] = useReducer(reducer, initialStore);
  const current = useRef(initialStore);
  const pending = useRef(new Map<string, AbortController>());
  const lastCreation = useRef<{ id: string; time: number } | null>(null);
  // Keep synchronous commands consistent even before React flushes a render.
  const commit = useCallback((action: Action) => {
    current.current = reducer(current.current, action);
    dispatch(action);
  }, []);

  useEffect(() => {
    let restored = emptyConversationState;
    try {
      restored =
        readConversationStorage(window.localStorage) ?? emptyConversationState;
    } catch {
      /* Storage may be blocked. */
    }
    commit({ type: "restore", state: restored });
    const requests = pending.current;
    return () => {
      requests.forEach((request) => request.abort());
      requests.clear();
    };
  }, [commit]);

  useEffect(() => {
    if (!store.isReady) return;
    try {
      writeConversationStorage(window.localStorage, store.data);
    } catch {
      /* Continue in memory if storage is blocked or full. */
    }
  }, [store.data, store.isReady]);

  function createConversation(
    title: string,
    characterId: string | null = null,
  ): string | null {
    if (!current.current.isReady || !title.trim()) return null;
    const now = performance.now();
    const previous = lastCreation.current;
    if (
      previous &&
      characterId === null &&
      now - previous.time < 400 &&
      current.current.data.conversations.some(
        (item) => item.id === previous.id && item.characterId === null,
      ) &&
      !current.current.data.messages.some(
        (item) => item.conversationId === previous.id,
      )
    ) {
      commit({ type: "select", id: previous.id });
      return previous.id;
    }
    const timestamp = new Date().toISOString();
    const conversation: Conversation = {
      id: crypto.randomUUID(),
      title: title.trim(),
      characterId,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    lastCreation.current = { id: conversation.id, time: now };
    commit({ type: "create", conversation });
    return conversation.id;
  }

  function selectConversation(id: string) {
    commit({ type: "select", id });
  }

  const detachCharacter = useCallback(
    (id: string) => {
      if (!current.current.isReady) return;
      commit({ type: "detachCharacter", id });
      try {
        writeConversationStorage(window.localStorage, current.current.data);
      } catch {
        /* Reconcile on next restore. */
      }
    },
    [commit],
  );

  const reconcileCharacters = useCallback(
    (ids: string[]) => {
      if (current.current.isReady) commit({ type: "reconcileCharacters", ids });
    },
    [commit],
  );
  function renameConversation(id: string, title: string) {
    commit({ type: "rename", id, title });
  }
  function deleteConversation(id: string) {
    pending.current.get(id)?.abort();
    pending.current.delete(id);
    commit({ type: "delete", id });
  }
  function getConversationMessages(id: string) {
    return current.current.data.messages.filter(
      (message) => message.conversationId === id,
    );
  }

  function sendMessage(content: string, defaultTitle: string): boolean {
    if (!current.current.isReady || !content.trim()) return false;
    const id =
      current.current.data.activeConversationId ??
      createConversation(defaultTitle);
    if (!id || pending.current.has(id)) return false;
    const request = new AbortController();
    pending.current.set(id, request);
    const message: ChatMessage = {
      id: crypto.randomUUID(),
      conversationId: id,
      role: "user",
      content,
      createdAt: new Date().toISOString(),
    };
    commit({ type: "addMessage", message });
    commit({ type: "pending", id });
    void getMockResponse(request.signal)
      .then((response) => {
        if (request.signal.aborted) return;
        commit({
          type: "addMessage",
          message: {
            id: crypto.randomUUID(),
            conversationId: id,
            role: "assistant",
            content: response,
            createdAt: new Date().toISOString(),
          },
        });
        commit({ type: "settled", id, failed: false });
      })
      .catch(() => {
        if (!request.signal.aborted)
          commit({ type: "settled", id, failed: true });
      })
      .finally(() => {
        if (pending.current.get(id) === request) pending.current.delete(id);
      });
    return true;
  }

  return {
    ...store.data,
    isReady: store.isReady,
    responding: store.responding,
    errors: store.errors,
    createConversation,
    detachCharacter,
    reconcileCharacters,
    selectConversation,
    renameConversation,
    deleteConversation,
    getConversationMessages,
    sendMessage,
  };
}
