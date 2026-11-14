import { createContext, useContext, type ReactNode } from "react";
import { useConversationManager } from "./hooks/useConversationManager";
import type { Conversation } from "./types/conversation";
const ConversationContext = createContext<ReturnType<
  typeof useConversationManager
> | null>(null);
export function ConversationProvider({
  children,
  conversations,
  ready,
}: {
  children: ReactNode;
  conversations: Conversation[];
  ready: boolean;
}) {
  const manager = useConversationManager(conversations, ready);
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
