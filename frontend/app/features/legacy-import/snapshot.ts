import {
  parseCharacterData,
  characterStorageKey,
} from "../characters/services/characterStorage.ts";
import {
  parseConversationData,
  conversationStorageKey,
} from "../conversations/services/conversationStorage.ts";
import type { Character } from "../characters/types/character";
import type { Conversation } from "../conversations/types/conversation";
import type { ChatMessage } from "../chat/types/chat";

export const maxImportBytes = 2 * 1024 * 1024;
export interface LegacySnapshot {
  version: 1;
  characters: Character[];
  conversations: Conversation[];
  messages: (Omit<ChatMessage, "role"> & { role: "USER" | "ASSISTANT" })[];
}
export interface ImportPreview {
  snapshot: LegacySnapshot;
  activeConversationId: string | null;
}
export type LegacyErrorKind =
  | "invalidCharacters"
  | "invalidHistory"
  | "references"
  | "timestamps"
  | "tooLarge"
  | "empty"
  | "storageUnavailable";
export class LegacyDataError extends Error {
  readonly kind: LegacyErrorKind;
  constructor(kind: LegacyErrorKind) {
    super(kind);
    this.kind = kind;
  }
}
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const noNul = (value: string) => !value.includes("\0");
const validId = (value: string) => value.length <= 128 && noNul(value);
const supportedDate = (value: string) =>
  value >= "0001-01-01T00:00:00.000Z" && value < "9999-12-31T23:59:59.000Z";

// This function is called only after the user asks for a preview. It never writes
// storage and never fetches. Missing stores are empty; corrupt stores are errors.
export function prepareLegacyImport(
  charactersRaw: string | null,
  historyRaw: string | null,
): ImportPreview {
  if (
    new TextEncoder().encode((charactersRaw ?? "") + (historyRaw ?? ""))
      .length > maxImportBytes
  )
    throw new LegacyDataError("tooLarge");
  let characterData: unknown, historyData: unknown;
  try {
    characterData =
      charactersRaw === null
        ? { version: 1, characters: [] }
        : JSON.parse(charactersRaw);
  } catch {
    throw new LegacyDataError("invalidCharacters");
  }
  try {
    historyData =
      historyRaw === null
        ? {
            version: 1,
            conversations: [],
            messages: [],
            activeConversationId: null,
          }
        : JSON.parse(historyRaw);
  } catch {
    throw new LegacyDataError("invalidHistory");
  }
  if (
    object(characterData) &&
    Array.isArray(characterData.characters) &&
    characterData.characters.length > 100
  )
    throw new LegacyDataError("tooLarge");
  if (
    object(historyData) &&
    ((Array.isArray(historyData.conversations) &&
      historyData.conversations.length > 500) ||
      (Array.isArray(historyData.messages) &&
        historyData.messages.length > 5000))
  )
    throw new LegacyDataError("tooLarge");
  const characters = parseCharacterData(characterData);
  if (!characters) throw new LegacyDataError("invalidCharacters");
  const history = parseConversationData(historyData);
  if (!history) throw new LegacyDataError("invalidHistory");
  if (
    !characters.length &&
    !history.conversations.length &&
    !history.messages.length
  )
    throw new LegacyDataError("empty");
  if (
    characters.some(
      (c) =>
        !validId(c.id) ||
        ![c.name, c.description, c.personality, c.systemPrompt].every(noNul),
    )
  )
    throw new LegacyDataError("invalidCharacters");
  const characterIds = new Set(characters.map((c) => c.id));
  const conversations = new Map(history.conversations.map((c) => [c.id, c]));
  if (
    history.conversations.some(
      (c) => c.characterId !== null && !characterIds.has(c.characterId),
    )
  )
    throw new LegacyDataError("references");
  if (
    history.conversations.some(
      (c) => !validId(c.id) || c.title.length > 160 || !noNul(c.title),
    ) ||
    history.messages.some(
      (m) => !validId(m.id) || m.content.length > 16000 || !noNul(m.content),
    )
  )
    throw new LegacyDataError("invalidHistory");
  if (
    [...characters, ...history.conversations].some(
      (c) => !supportedDate(c.createdAt) || !supportedDate(c.updatedAt),
    ) ||
    history.messages.some((m) => {
      const parent = conversations.get(m.conversationId)!;
      return (
        !supportedDate(m.createdAt) ||
        m.createdAt < parent.createdAt ||
        m.createdAt > parent.updatedAt
      );
    })
  )
    throw new LegacyDataError("timestamps");
  const snapshot: LegacySnapshot = {
    version: 1,
    characters,
    conversations: history.conversations,
    messages: history.messages.map((m) => ({
      ...m,
      role: m.role === "user" ? "USER" : "ASSISTANT",
    })),
  };
  if (
    new TextEncoder().encode(JSON.stringify(snapshot)).length > maxImportBytes
  )
    throw new LegacyDataError("tooLarge");
  return { snapshot, activeConversationId: history.activeConversationId };
}
export function readLegacyPreview(
  storage: Pick<Storage, "getItem">,
): ImportPreview {
  let characters: string | null, history: string | null;
  try {
    characters = storage.getItem(characterStorageKey);
    history = storage.getItem(conversationStorageKey);
  } catch {
    throw new LegacyDataError("storageUnavailable");
  }
  return prepareLegacyImport(characters, history);
}
