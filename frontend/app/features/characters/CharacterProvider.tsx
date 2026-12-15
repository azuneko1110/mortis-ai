import { createContext, useContext, type ReactNode } from "react";
import { useCharacterManager } from "./hooks/useCharacterManager";
import type { Card, NavigationPage } from "~/lib/api/navigation";
const CharacterContext = createContext<ReturnType<
  typeof useCharacterManager
> | null>(null);
export function CharacterProvider({
  children,
  characters,
  ready,
}: {
  children: ReactNode;
  characters: NavigationPage<Card>;
  ready: boolean;
}) {
  const manager = useCharacterManager(characters, ready);
  return (
    <CharacterContext.Provider value={manager}>
      {children}
    </CharacterContext.Provider>
  );
}
export function useCharacters() {
  const manager = useContext(CharacterContext);
  if (!manager) throw new Error("CharacterProvider is required");
  return manager;
}
