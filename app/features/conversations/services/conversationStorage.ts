import type { ChatMessage } from "../../chat/types/chat";
import type { Conversation, ConversationState } from "../types/conversation";

export const conversationStorageKey = "mortis-ai:conversations:v1";
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;
const timestamp = (value: unknown): value is string =>
  typeof value === "string" &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;

export function parseConversationData(
  value: unknown,
): ConversationState | null {
  if (
    !record(value) ||
    value.version !== 1 ||
    !Array.isArray(value.conversations) ||
    !Array.isArray(value.messages)
  )
    return null;
  const conversations: Conversation[] = [];
  const conversationIds = new Set<string>();
  for (const item of value.conversations) {
    if (
      !record(item) ||
      !text(item.id) ||
      conversationIds.has(item.id) ||
      !text(item.title) ||
      !(item.characterId === null || text(item.characterId)) ||
      !timestamp(item.createdAt) ||
      !timestamp(item.updatedAt) ||
      item.updatedAt < item.createdAt
    )
      return null;
    conversationIds.add(item.id);
    conversations.push({
      id: item.id,
      title: item.title.trim(),
      characterId: item.characterId,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    });
  }
  const messages: ChatMessage[] = [];
  const messageIds = new Set<string>();
  for (const item of value.messages) {
    if (
      !record(item) ||
      !text(item.id) ||
      messageIds.has(item.id) ||
      !text(item.conversationId) ||
      !conversationIds.has(item.conversationId) ||
      !(item.role === "user" || item.role === "assistant") ||
      !text(item.content) ||
      !timestamp(item.createdAt)
    )
      return null;
    messageIds.add(item.id);
    messages.push({
      id: item.id,
      conversationId: item.conversationId,
      role: item.role,
      content: item.content,
      createdAt: item.createdAt,
    });
  }
  if (!(
    value.activeConversationId === null ||
    typeof value.activeConversationId === "string"
  ))
    return null;
  conversations.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const activeConversationId =
    typeof value.activeConversationId === "string" &&
    conversationIds.has(value.activeConversationId)
      ? value.activeConversationId
      : (conversations[0]?.id ?? null);
  return { conversations, messages, activeConversationId };
}

export function readConversationStorage(
  storage: Pick<Storage, "getItem">,
): ConversationState | null {
  try {
    const saved = storage.getItem(conversationStorageKey);
    return saved === null ? null : parseConversationData(JSON.parse(saved));
  } catch {
    return null;
  }
}

export function writeConversationStorage(
  storage: Pick<Storage, "setItem">,
  state: ConversationState,
): boolean {
  try {
    storage.setItem(
      conversationStorageKey,
      JSON.stringify({ version: 1, ...state }),
    );
    return true;
  } catch {
    return false;
  }
}
