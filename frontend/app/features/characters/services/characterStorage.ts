import {
  isExampleDialogues,
  avatarPresets,
  type Character,
} from "../types/character.ts";
import {
  normalizeCharacter,
  validateCharacter,
} from "../state/characterState.ts";

export const characterStorageKey = "mortis-ai:characters:v1";
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const timestamp = (value: unknown): value is string =>
  typeof value === "string" &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;

export function parseCharacterData(value: unknown): Character[] | null {
  if (!record(value) || value.version !== 1 || !Array.isArray(value.characters))
    return null;
  const characters: Character[] = [];
  const ids = new Set<string>();
  for (const item of value.characters) {
    if (
      !record(item) ||
      (item.exampleDialogues !== undefined &&
        !isExampleDialogues(item.exampleDialogues)) ||
      typeof item.id !== "string" ||
      !item.id.trim() ||
      ids.has(item.id) ||
      typeof item.name !== "string" ||
      typeof item.description !== "string" ||
      typeof item.personality !== "string" ||
      typeof item.systemPrompt !== "string" ||
      !(
        item.avatar === null ||
        (typeof item.avatar === "string" &&
          avatarPresets.some((preset) => preset === item.avatar))
      ) ||
      !timestamp(item.createdAt) ||
      !timestamp(item.updatedAt) ||
      item.updatedAt < item.createdAt
    )
      return null;
    const character: Character = {
      id: item.id,
      name: item.name,
      description: item.description,
      avatar: item.avatar as Character["avatar"],
      personality: item.personality,
      systemPrompt: item.systemPrompt,
      ...(item.exampleDialogues === undefined
        ? {}
        : {
            exampleDialogues:
              item.exampleDialogues as Character["exampleDialogues"],
          }),
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    };
    if (Object.keys(validateCharacter(character)).length) return null;
    ids.add(character.id);
    characters.push({ ...character, ...normalizeCharacter(character) });
  }
  return characters;
}

export function readCharacterStorage(
  storage: Pick<Storage, "getItem">,
): Character[] | null {
  try {
    const saved = storage.getItem(characterStorageKey);
    return saved === null ? null : parseCharacterData(JSON.parse(saved));
  } catch {
    return null;
  }
}

export function writeCharacterStorage(
  storage: Pick<Storage, "setItem">,
  characters: Character[],
): boolean {
  try {
    storage.setItem(
      characterStorageKey,
      JSON.stringify({ version: 1, characters }),
    );
    return true;
  } catch {
    return false;
  }
}
