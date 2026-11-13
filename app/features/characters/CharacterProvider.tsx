import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useCharacterManager } from "./hooks/useCharacterManager";
import { useConversations } from "../conversations/ConversationProvider";

const CharacterContext = createContext<ReturnType<
  typeof useCharacterManager
> | null>(null);

export function CharacterProvider({ children }: { children: ReactNode }) {
  const manager = useCharacterManager();
  const conversations = useConversations();
  const { reconcileCharacters } = conversations;
  useEffect(() => {
    // A missing/corrupt store or interrupted two-key write must not leave orphans.
    // Wait for both stores so the SSR/initial empty state never detaches valid IDs.
    if (manager.isReady && conversations.isReady)
      reconcileCharacters(manager.characters.map((item) => item.id));
  }, [
    manager.isReady,
    manager.characters,
    conversations.isReady,
    reconcileCharacters,
  ]);
  function deleteCharacter(id: string) {
    if (!manager.getCharacter(id) || !conversations.isReady) return false;
    // Persist detachment first, then remove the character. On reload the
    // reconciliation above repairs a missing reference if either write failed.
    conversations.detachCharacter(id);
    return manager.deleteCharacter(id);
  }
  return (
    <CharacterContext.Provider value={{ ...manager, deleteCharacter }}>
      {children}
    </CharacterContext.Provider>
  );
}

export function useCharacters() {
  const manager = useContext(CharacterContext);
  if (!manager) throw new Error("CharacterProvider is required");
  return manager;
}
