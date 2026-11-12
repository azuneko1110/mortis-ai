import { createContext, useContext, type ReactNode } from "react";
import { useConversationManager } from "./hooks/useConversationManager";

const ConversationContext = createContext<ReturnType<
  typeof useConversationManager
> | null>(null);
export function ConversationProvider({ children }: { children: ReactNode }) {
  const manager = useConversationManager();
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
