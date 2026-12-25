import { readPresentation } from "../../features/chat/expression/presentation.ts";
import type { Character } from "../../features/characters/types/character";
import {
  avatarPresets,
  isExampleDialogues,
  initiativeLevels,
  expressionStyles,
  responseLengths,
} from "../../features/characters/types/character.ts";
import type { Conversation } from "../../features/conversations/types/conversation";
import type { ChatImage, ChatMessage } from "../../features/chat/types/chat";

const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const isId = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const date = (v: unknown): v is string =>
  typeof v === "string" && /Z$/.test(v) && Number.isFinite(Date.parse(v));
const invalid = (): never => {
  throw new Error("Invalid API response");
};
export function character(v: unknown): Character {
  if (
    !object(v) ||
    (v.exampleDialogues !== undefined &&
      !isExampleDialogues(v.exampleDialogues)) ||
    !isId(v.id) ||
    typeof v.name !== "string" ||
    !v.name.trim() ||
    typeof v.description !== "string" ||
    typeof v.personality !== "string" ||
    typeof v.systemPrompt !== "string" ||
    (v.expressionStyle !== undefined &&
      !expressionStyles.some((style) => style === v.expressionStyle)) ||
    (v.responseLength !== undefined &&
      !responseLengths.some((length) => length === v.responseLength)) ||
    (v.internalMonologueEnabled !== undefined &&
      typeof v.internalMonologueEnabled !== "boolean") ||
    (v.initiative !== undefined &&
      !initiativeLevels.some((level) => level === v.initiative)) ||
    !date(v.createdAt) ||
    !date(v.updatedAt) ||
    !(v.publishedAt == null || date(v.publishedAt)) ||
    !(v.copiedFromAuthor == null || typeof v.copiedFromAuthor === "string") ||
    !(v.avatar === null || avatarPresets.some((a) => a === v.avatar))
  )
    return invalid();
  return {
    id: v.id,
    name: v.name,
    description: v.description,
    personality: v.personality,
    systemPrompt: v.systemPrompt,
    exampleDialogues: (v.exampleDialogues ??
      []) as Character["exampleDialogues"],
    expressionStyle: (v.expressionStyle ??
      "DIALOGUE") as Character["expressionStyle"],
    responseLength: (v.responseLength ??
      "MEDIUM") as Character["responseLength"],
    internalMonologueEnabled: (v.internalMonologueEnabled ?? false) as boolean,
    initiative: (v.initiative ?? "LOW") as Character["initiative"],
    avatar: v.avatar as Character["avatar"],
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
    publishedAt: v.publishedAt ?? null,
    copiedFromAuthor: v.copiedFromAuthor ?? null,
  };
}
export function conversation(v: unknown): Conversation {
  if (
    !object(v) ||
    !isId(v.id) ||
    typeof v.title !== "string" ||
    !(v.characterId === null || isId(v.characterId)) ||
    !date(v.createdAt) ||
    !date(v.updatedAt)
  )
    return invalid();
  return {
    id: v.id,
    title: v.title,
    characterId: v.characterId,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
  };
}
export function message(v: unknown): ChatMessage {
  if (
    !object(v) ||
    !isId(v.id) ||
    !isId(v.conversationId) ||
    !(v.role === "USER" || v.role === "ASSISTANT") ||
    typeof v.content !== "string" ||
    !date(v.createdAt) ||
    (v.images !== undefined &&
      (!Array.isArray(v.images) ||
        v.images.length > 4 ||
        (v.images.length > 0 && v.role !== "USER")))
  )
    return invalid();
  const images = ((v.images ?? []) as unknown[]).map(chatImage);
  return {
    id: v.id,
    conversationId: v.conversationId,
    role: v.role === "USER" ? "user" : "assistant",
    content: v.content,
    ...(v.presentation == null
      ? {}
      : {
          presentation:
            v.role === "ASSISTANT"
              ? readPresentation(v.presentation, v.content)
              : invalid(),
        }),
    ...(images.length > 0 ? { images } : {}),
    createdAt: v.createdAt,
  };
}
export function chatImage(v: unknown): ChatImage {
  if (
    !object(v) ||
    !isId(v.id) ||
    !(v.contentType === "image/jpeg" || v.contentType === "image/png") ||
    ![v.width, v.height].every(
      (n) => Number.isInteger(n) && Number(n) > 0 && Number(n) <= 1568,
    )
  )
    return invalid();
  return {
    id: v.id,
    contentType: v.contentType,
    width: Number(v.width),
    height: Number(v.height),
  };
}
export function list<T>(parse: (value: unknown) => T) {
  return (v: unknown): T[] => (Array.isArray(v) ? v.map(parse) : invalid());
}
export function empty(v: unknown): null {
  return v === null ? null : invalid();
}
