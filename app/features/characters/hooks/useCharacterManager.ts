import { useCallback, useEffect, useReducer, useRef } from "react";
import type { Character, CharacterInput } from "../types/character";
import {
  characterReducer,
  validateCharacter,
  type CharacterAction,
} from "../state/characterState";
import {
  readCharacterStorage,
  writeCharacterStorage,
} from "../services/characterStorage";

interface Store {
  characters: Character[];
  isReady: boolean;
}
const initialStore: Store = { characters: [], isReady: false };
function reducer(store: Store, action: CharacterAction): Store {
  return {
    characters: characterReducer(store.characters, action),
    isReady: store.isReady || action.type === "restore",
  };
}

export function useCharacterManager() {
  const [store, dispatch] = useReducer(reducer, initialStore);
  const current = useRef(initialStore);
  const commit = useCallback((action: CharacterAction) => {
    current.current = reducer(current.current, action);
    dispatch(action);
  }, []);
  useEffect(() => {
    let characters: Character[] = [];
    try {
      characters = readCharacterStorage(window.localStorage) ?? [];
    } catch {
      /* Use memory when storage is blocked. */
    }
    commit({ type: "restore", characters });
  }, [commit]);
  useEffect(() => {
    if (!store.isReady) return;
    try {
      writeCharacterStorage(window.localStorage, store.characters);
    } catch {
      /* Keep working in memory. */
    }
  }, [store.characters, store.isReady]);

  function getCharacter(id: string) {
    return current.current.characters.find((item) => item.id === id);
  }
  function createCharacter(input: CharacterInput): Character | null {
    if (
      !current.current.isReady ||
      Object.keys(validateCharacter(input)).length
    )
      return null;
    const at = new Date().toISOString();
    const character: Character = {
      ...input,
      id: crypto.randomUUID(),
      createdAt: at,
      updatedAt: at,
    };
    commit({ type: "create", character });
    return getCharacter(character.id) ?? null;
  }
  function updateCharacter(id: string, input: CharacterInput): boolean {
    if (
      !current.current.isReady ||
      !getCharacter(id) ||
      Object.keys(validateCharacter(input)).length
    )
      return false;
    commit({ type: "update", id, input, at: new Date().toISOString() });
    return true;
  }
  function deleteCharacter(id: string): boolean {
    if (!current.current.isReady || !getCharacter(id)) return false;
    commit({ type: "delete", id });
    return true;
  }
  return {
    ...store,
    createCharacter,
    getCharacter,
    updateCharacter,
    deleteCharacter,
    listCharacters: () => [...current.current.characters],
  };
}
