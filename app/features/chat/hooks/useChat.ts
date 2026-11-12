import { useEffect, useRef, useState } from "react";
import { getMockResponse } from "../services/mockChatService";
import type { ChatMessage, ChatRole } from "../types/chat";

function createMessage(role: ChatRole, content: string): ChatMessage {
  return {
    id: crypto.randomUUID(),
    role,
    content,
    createdAt: new Date().toISOString(),
  };
}

export function useChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isResponding, setIsResponding] = useState(false);
  const [hasError, setHasError] = useState(false);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  function sendMessage(content: string): boolean {
    if (!content.trim() || pending.current) return false;

    // A synchronous guard also prevents two submissions before React re-renders.
    const request = new AbortController();
    pending.current = request;
    setHasError(false);
    const message = createMessage("user", content);
    setMessages((current) => [...current, message]);
    setIsResponding(true);

    void getMockResponse(request.signal)
      .then((response) => {
        if (request.signal.aborted) return;
        const message = createMessage("assistant", response);
        setMessages((current) => [...current, message]);
      })
      .catch(() => {
        if (!request.signal.aborted) setHasError(true);
      })
      .finally(() => {
        if (request.signal.aborted) return;
        pending.current = null;
        setIsResponding(false);
      });

    return true;
  }

  return { messages, isResponding, hasError, sendMessage };
}
