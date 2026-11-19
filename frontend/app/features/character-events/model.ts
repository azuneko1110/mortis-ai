import { isId } from "../../lib/api/models.ts";
import { stages, type StateView } from "../character-state/model.ts";
export const statuses = [
  "LOCKED",
  "AVAILABLE",
  "IN_PROGRESS",
  "COMPLETED",
] as const;
export type Status = (typeof statuses)[number];
export type Relationship = StateView["relationship"];
export type EventBlock =
  | { type: "narration"; text: string }
  | { type: "dialogue"; speaker: "character"; text: string };
export interface LocalizedContent {
  title: string;
  blocks: EventBlock[];
  choices: Record<string, string>;
}
export interface EventContent {
  defaultLanguage: "en" | "zh-CN";
  locales: Partial<Record<"en" | "zh-CN", LocalizedContent>>;
}
export interface EventSummary {
  eventId: string;
  title: string;
  titles?: Record<string, string>;
  definitionVersion: number;
  epoch: number;
  status: Status;
  available: boolean;
  completed: boolean;
  attemptId: string | null;
}
export interface Resolution {
  characterId: string;
  eventId: string;
  title: string;
  definitionVersion: number;
  epoch: number;
  attemptId: string;
  status: "COMPLETED";
  choiceId: string;
  outcomeId: string;
  narration: string | null;
  content?: EventContent;
  familiarityChange: number;
  trustChange: number;
  relationship: Relationship;
  completedAt: string;
}
export interface EventDetail {
  event: EventSummary;
  introduction: string | null;
  content?: EventContent;
  choices: { id: string; text: string }[];
  resolution: Resolution | null;
}
export interface EventInvitation {
  id: string;
  characterId: string;
  eventId: string;
  definitionVersion: number;
  epoch: number;
  attemptId: string;
  status: "OFFERED" | "ACCEPTED" | "DISMISSED" | "EXPIRED";
  content: EventContent;
  offeredAt: string;
  expiresAt: string;
}
export function invitation(value: unknown): EventInvitation | null {
  if (value === null) return null;
  if (
    !object(value) ||
    !isId(value.id) ||
    !isId(value.characterId) ||
    !["OFFERED", "ACCEPTED", "DISMISSED", "EXPIRED"].includes(
      value.status as string,
    ) ||
    !date(value.offeredAt) ||
    !date(value.expiresAt) ||
    Date.parse(value.expiresAt as string) <=
      Date.parse(value.offeredAt as string)
  )
    return invalid();
  const identity = operation(value),
    authored = content(value.content);
  if (
    Object.values(authored.locales).some(
      (locale) => Object.keys(locale.choices).length,
    )
  )
    return invalid();
  return {
    id: value.id,
    characterId: value.characterId,
    eventId: identity.eventId,
    definitionVersion: identity.definitionVersion,
    epoch: identity.epoch,
    attemptId: identity.attemptId,
    status: value.status as EventInvitation["status"],
    content: authored,
    offeredAt: value.offeredAt as string,
    expiresAt: value.expiresAt as string,
  };
}
export interface Operation {
  eventId: string;
  definitionVersion: number;
  epoch: number;
  attemptId: string;
  choiceId?: string;
  invitationId?: string;
}
export const eventErrors = {
  event_invitation_stale: "eventInvitationStale",
  event_not_found: "eventNotFound",
  event_locked: "eventLocked",
  event_invalid_choice: "eventInvalidChoice",
  event_stale_attempt: "eventStaleAttempt",
  event_already_completed: "eventAlreadyCompleted",
  event_resolution_conflict: "eventResolutionConflict",
  event_definition_mismatch: "eventDefinitionMismatch",
  event_progression_invalid: "eventProgressionInvalid",
} as const;
export const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
export const identifier = (v: unknown): v is string =>
  typeof v === "string" && /^[a-z][a-z0-9_.-]{0,79}$/.test(v);
const integer = (v: unknown, min = 0): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min;
const text = (v: unknown, max: number): v is string =>
  typeof v === "string" && !!v.trim() && v.length <= max;
const date = (v: unknown): v is string =>
  typeof v === "string" && Number.isFinite(Date.parse(v));
function invalid(): never {
  throw new Error("Invalid event response");
}
const languages = ["en", "zh-CN"] as const;
export function content(value: unknown): EventContent {
  if (
    !object(value) ||
    !languages.includes(value.defaultLanguage as "en" | "zh-CN") ||
    !object(value.locales) ||
    !Object.hasOwn(value.locales, value.defaultLanguage as string) ||
    Object.keys(value.locales).some(
      (key) => !languages.includes(key as "en" | "zh-CN"),
    )
  )
    return invalid();
  const locales: EventContent["locales"] = {};
  for (const [language, raw] of Object.entries(value.locales)) {
    if (
      !object(raw) ||
      !text(raw.title, 160) ||
      !Array.isArray(raw.blocks) ||
      !raw.blocks.length ||
      raw.blocks.length > 32 ||
      !object(raw.choices) ||
      Object.keys(raw.choices).length > 32
    )
      return invalid();
    let length = 0;
    const blocks: EventBlock[] = raw.blocks.map((block) => {
      if (
        !object(block) ||
        !text(block.text, 4000) ||
        block.text.includes("\0") ||
        Object.keys(block).some(
          (key) => !["type", "speaker", "text"].includes(key),
        )
      )
        return invalid();
      length += block.text.length;
      if (block.type === "narration" && block.speaker == null)
        return { type: "narration", text: block.text };
      if (block.type === "dialogue" && block.speaker === "character")
        return { type: "dialogue", speaker: "character", text: block.text };
      return invalid();
    });
    if (length > 8000) return invalid();
    const choices: Record<string, string> = {};
    for (const [id, label] of Object.entries(raw.choices)) {
      if (!identifier(id) || !text(label, 500)) return invalid();
      choices[id] = label;
    }
    locales[language as "en" | "zh-CN"] = { title: raw.title, blocks, choices };
  }
  return { defaultLanguage: value.defaultLanguage as "en" | "zh-CN", locales };
}
export function localized(value: EventContent, language: string) {
  const key = /^zh(?:-|$)/i.test(language)
    ? "zh-CN"
    : /^en(?:-|$)/i.test(language)
      ? "en"
      : null;
  const selected = key && value.locales[key] ? key : value.defaultLanguage;
  return { language: selected, ...value.locales[selected]! };
}
export function eventTitle(value: EventSummary, language: string) {
  const key = /^zh(?:-|$)/i.test(language)
    ? "zh-CN"
    : /^en(?:-|$)/i.test(language)
      ? "en"
      : language;
  return value.titles?.[key] ?? value.title;
}
export function relationship(value: unknown): Relationship {
  if (
    !object(value) ||
    !integer(value.familiarity) ||
    value.familiarity > 100 ||
    !integer(value.trust) ||
    value.trust > 100 ||
    !stages.includes(value.stage as Relationship["stage"]) ||
    !integer(value.version) ||
    !date(value.updatedAt)
  )
    return invalid();
  return {
    familiarity: value.familiarity,
    trust: value.trust,
    stage: value.stage as Relationship["stage"],
    version: value.version,
    updatedAt: value.updatedAt,
  };
}
export function operation(value: unknown): Operation {
  if (
    !object(value) ||
    !identifier(value.eventId) ||
    !integer(value.definitionVersion, 1) ||
    !integer(value.epoch) ||
    !isId(value.attemptId) ||
    (value.invitationId !== undefined &&
      (!isId(value.invitationId) || value.choiceId !== undefined)) ||
    (value.choiceId !== undefined && !identifier(value.choiceId))
  )
    return invalid();
  return {
    eventId: value.eventId,
    definitionVersion: value.definitionVersion,
    epoch: value.epoch,
    attemptId: value.attemptId,
    ...(value.choiceId === undefined ? {} : { choiceId: value.choiceId }),
    ...(value.invitationId === undefined
      ? {}
      : { invitationId: value.invitationId as string }),
  };
}
export function summary(value: unknown): EventSummary {
  if (
    !object(value) ||
    !identifier(value.eventId) ||
    !text(value.title, 160) ||
    !integer(value.definitionVersion, 1) ||
    !integer(value.epoch) ||
    !statuses.includes(value.status as Status) ||
    value.available !== (value.status === "AVAILABLE") ||
    value.completed !== (value.status === "COMPLETED") ||
    (value.attemptId !== null && !isId(value.attemptId)) ||
    ["IN_PROGRESS", "COMPLETED"].includes(value.status as string) !==
      (value.attemptId !== null)
  )
    return invalid();
  return {
    eventId: value.eventId,
    title: value.title,
    ...(value.titles === undefined ? {} : { titles: titles(value.titles) }),
    definitionVersion: value.definitionVersion,
    epoch: value.epoch,
    status: value.status as Status,
    available: value.available as boolean,
    completed: value.completed as boolean,
    attemptId: value.attemptId as string | null,
  };
}
function titles(value: unknown): Record<string, string> {
  if (
    !object(value) ||
    Object.entries(value).some(
      ([language, title]) =>
        !languages.includes(language as "en" | "zh-CN") || !text(title, 160),
    )
  )
    return invalid();
  return value as Record<string, string>;
}
export function summaries(value: unknown): EventSummary[] {
  if (!Array.isArray(value)) return invalid();
  const items = value.map(summary);
  if (new Set(items.map((item) => item.eventId)).size !== items.length)
    return invalid();
  return items;
}
export function resolution(value: unknown): Resolution {
  if (
    !object(value) ||
    !isId(value.characterId) ||
    !text(value.title, 160) ||
    value.status !== "COMPLETED" ||
    !identifier(value.choiceId) ||
    !identifier(value.outcomeId) ||
    (value.narration !== null && !text(value.narration, 4000)) ||
    !integer(value.familiarityChange, -100) ||
    value.familiarityChange > 100 ||
    !integer(value.trustChange, -100) ||
    value.trustChange > 100 ||
    !date(value.completedAt)
  )
    return invalid();
  const identity = operation(value);
  const authored = value.content == null ? undefined : content(value.content);
  if (
    authored &&
    Object.values(authored.locales).some(
      (locale) => Object.keys(locale.choices).length,
    )
  )
    return invalid();
  return {
    ...identity,
    characterId: value.characterId,
    title: value.title,
    status: "COMPLETED",
    choiceId: value.choiceId,
    outcomeId: value.outcomeId,
    narration: value.narration as string | null,
    ...(authored ? { content: authored } : {}),
    familiarityChange: value.familiarityChange,
    trustChange: value.trustChange,
    relationship: relationship(value.relationship),
    completedAt: value.completedAt,
  };
}
export function detail(value: unknown): EventDetail {
  if (
    !object(value) ||
    (value.introduction !== null && !text(value.introduction, 4000)) ||
    !Array.isArray(value.choices) ||
    value.choices.length > 32
  )
    return invalid();
  const event = summary(value.event);
  const authored = value.content == null ? undefined : content(value.content);
  const choices = value.choices.map((item) => {
    if (!object(item) || !identifier(item.id) || !text(item.text, 500))
      return invalid();
    return { id: item.id, text: item.text };
  });
  if (new Set(choices.map((item) => item.id)).size !== choices.length)
    return invalid();
  const receipt =
    value.resolution === null ? null : resolution(value.resolution);
  if (
    authored &&
    (event.status !== "IN_PROGRESS" ||
      Object.values(authored.locales).some(
        (locale) =>
          Object.keys(locale.choices).length !== choices.length ||
          choices.some((choice) => !Object.hasOwn(locale.choices, choice.id)),
      ))
  )
    return invalid();
  if (
    (event.status === "COMPLETED") !== !!receipt ||
    (event.status !== "IN_PROGRESS" &&
      (choices.length || value.introduction !== null)) ||
    (event.status === "IN_PROGRESS" &&
      (!choices.length || value.introduction === null)) ||
    (receipt &&
      (receipt.eventId !== event.eventId ||
        receipt.attemptId !== event.attemptId ||
        receipt.epoch !== event.epoch ||
        receipt.definitionVersion !== event.definitionVersion))
  )
    return invalid();
  return {
    event,
    introduction: value.introduction as string | null,
    ...(authored ? { content: authored } : {}),
    choices,
    resolution: receipt,
  };
}
