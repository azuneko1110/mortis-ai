import { isId } from "../../lib/api/models.ts";
export const categories = [
  "USER_FACT",
  "USER_PREFERENCE",
  "RELATIONSHIP",
  "SHARED_EXPERIENCE",
  "OTHER",
] as const;
export type Category = (typeof categories)[number];
export interface Memory {
  id: string;
  characterId: string;
  conversationId: string | null;
  category: Category;
  content: string;
  source: "MANUAL" | "AUTO";
  createdAt: string;
  updatedAt: string;
}
export function memory(value: unknown): Memory {
  if (!value || typeof value !== "object") throw new Error("Invalid memory");
  const v = value as Record<string, unknown>;
  if (
    !isId(v.id) ||
    !isId(v.characterId) ||
    !(v.conversationId === null || isId(v.conversationId)) ||
    !categories.includes(v.category as Category) ||
    typeof v.content !== "string" ||
    !v.content.trim() ||
    v.content.length > 1000 ||
    !["MANUAL", "AUTO"].includes(v.source as string) ||
    ![v.createdAt, v.updatedAt].every(
      (d) => typeof d === "string" && Number.isFinite(Date.parse(d)),
    )
  )
    throw new Error("Invalid memory");
  return {
    id: v.id,
    characterId: v.characterId,
    conversationId: v.conversationId,
    category: v.category as Category,
    content: v.content,
    source: v.source as Memory["source"],
    createdAt: v.createdAt as string,
    updatedAt: v.updatedAt as string,
  };
}
export function settings(value: unknown): { autoExtraction: boolean } {
  if (
    !value ||
    typeof value !== "object" ||
    !("autoExtraction" in value) ||
    typeof value.autoExtraction !== "boolean"
  )
    throw new Error("Invalid settings");
  return { autoExtraction: value.autoExtraction };
}
