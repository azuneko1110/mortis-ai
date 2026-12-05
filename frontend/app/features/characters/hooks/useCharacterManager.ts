import { useActionMutation } from "~/lib/api/useActionMutation";
import type { Character, CharacterInput } from "../types/character";
export function useCharacterManager(characters: Character[], ready: boolean) {
  const mutation = useActionMutation();
  return {
    characters,
    isReady: ready && !mutation.busy,
    error: mutation.error,
    busy: mutation.busy,
    getCharacter: (id: string) => characters.find((item) => item.id === id),
    async createCharacter(input: CharacterInput) {
      const result = await mutation.submit<Character>({
        operation: "character.create",
        input,
      });
      return result.ok ? result.value : null;
    },
    async updateCharacter(
      id: string,
      input: CharacterInput,
      expectedUpdatedAt: string,
    ) {
      const result = await mutation.submit<Character>({
        operation: "character.update",
        id,
        input,
        expectedUpdatedAt,
      });
      return result.ok ? result.value : null;
    },
    async deleteCharacter(id: string) {
      const result = await mutation.submit<null>({
        operation: "character.delete",
        id,
      });
      return result.ok;
    },
  };
}
