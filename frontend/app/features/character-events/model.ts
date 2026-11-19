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
export interface EventSummary {
  eventId: string;
  title: string;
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
  familiarityChange: number;
  trustChange: number;
  relationship: Relationship;
  completedAt: string;
}
export interface EventDetail {
  event: EventSummary;
  introduction: string | null;
  choices: { id: string; text: string }[];
  resolution: Resolution | null;
}
export interface Operation {
  eventId: string;
  definitionVersion: number;
  epoch: number;
  attemptId: string;
  choiceId?: string;
}
export const eventErrors = {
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
    (value.choiceId !== undefined && !identifier(value.choiceId))
  )
    return invalid();
  return {
    eventId: value.eventId,
    definitionVersion: value.definitionVersion,
    epoch: value.epoch,
    attemptId: value.attemptId,
    ...(value.choiceId === undefined ? {} : { choiceId: value.choiceId }),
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
    definitionVersion: value.definitionVersion,
    epoch: value.epoch,
    status: value.status as Status,
    available: value.available as boolean,
    completed: value.completed as boolean,
    attemptId: value.attemptId as string | null,
  };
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
  return {
    ...identity,
    characterId: value.characterId,
    title: value.title,
    status: "COMPLETED",
    choiceId: value.choiceId,
    outcomeId: value.outcomeId,
    narration: value.narration as string | null,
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
    choices,
    resolution: receipt,
  };
}
