import type { Character } from "../../features/characters/types/character";
import { avatarPresets } from "../../features/characters/types/character.ts";
import { conversation, isId } from "./models.ts";

export type Card = Pick<
  Character,
  "id" | "avatar" | "name" | "description" | "createdAt"
> & { latestConversationId: string | null };
export interface NavigationPage<T> {
  items: T[];
  nextCursor: string | null;
  focused: T | null;
}
function card(raw: unknown): Card {
  const v = raw as Card;
  if (
    !v ||
    !isId(v.id) ||
    typeof v.name !== "string" ||
    !v.name.trim() ||
    typeof v.description !== "string" ||
    !(v.avatar === null || avatarPresets.includes(v.avatar)) ||
    typeof v.createdAt !== "string" ||
    !Number.isFinite(Date.parse(v.createdAt)) ||
    !(v.latestConversationId === null || isId(v.latestConversationId))
  )
    throw new Error("Invalid navigation card");
  return {
    id: v.id,
    name: v.name,
    avatar: v.avatar,
    description: v.description,
    createdAt: v.createdAt,
    latestConversationId: v.latestConversationId,
  };
}
function page<T>(
  raw: unknown,
  decode: (item: unknown) => T,
): NavigationPage<T> {
  const v = raw as NavigationPage<unknown>;
  if (
    !v ||
    !Array.isArray(v.items) ||
    v.items.length > 50 ||
    !(
      v.nextCursor === null ||
      (typeof v.nextCursor === "string" &&
        v.nextCursor.length > 0 &&
        v.nextCursor.length <= 80)
    )
  )
    throw new Error("Invalid navigation page");
  return {
    items: v.items.map(decode),
    nextCursor: v.nextCursor,
    focused: v.focused === null ? null : decode(v.focused),
  };
}
export const cards = (raw: unknown) => page(raw, card);
export function chats(raw: unknown) {
  const decoded = page(raw, conversation);
  if (
    !raw ||
    typeof raw !== "object" ||
    !("imagesEnabled" in raw) ||
    typeof raw.imagesEnabled !== "boolean"
  )
    throw new Error("Missing chat capabilities");
  return { ...decoded, imagesEnabled: raw.imagesEnabled };
}
