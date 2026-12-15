import { createContext, useContext, type ReactNode } from "react";
import { useConversationManager } from "./hooks/useConversationManager";
import type { chats } from "~/lib/api/navigation";
import type { UiError } from "~/lib/api/types";
const ConversationContext = createContext<ReturnType<
  typeof useConversationManager
> | null>(null);
export function ConversationProvider({
  children,
  ownerId,
  conversations,
  ready,
  error = null,
}: {
  children: ReactNode;
  ownerId: string;
  conversations: ReturnType<typeof chats>;
  ready: boolean;
  error?: UiError | null;
}) {
  const manager = useConversationManager(ownerId, conversations, ready, error);
  return (
    <ConversationContext.Provider value={manager}>
      {children}
    </ConversationContext.Provider>
  );
}
export function useConversations() {
  const manager = useContext(ConversationContext);
  if (!manager) throw new Error("ConversationProvider is required");
  return manager;
}
