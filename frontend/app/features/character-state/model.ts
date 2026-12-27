import { isId } from "../../lib/api/models.ts";
export const stages = [
  "STRANGER",
  "ACQUAINTANCE",
  "FAMILIAR",
  "CLOSE",
] as const;
export const moods = [
  "NEUTRAL",
  "HAPPY",
  "SAD",
  "WORRIED",
  "FRUSTRATED",
  "CALM",
] as const;
export const stateModes = ["OFF", "MANUAL", "LLM_ASSISTED"] as const;
export const dispositions = ["OPEN", "SLOW", "NEVER"] as const;
const romanceStatuses = ["NONE", "INTERESTED", "DATING"] as const;
export type Disposition = (typeof dispositions)[number];
export const romanceStyles = [
  "AUTO",
  "TSUNDERE",
  "DIRECT",
  "RESERVED",
  "CLINGY",
] as const;
export type RomanceStyle = (typeof romanceStyles)[number];
type RomanceStatus = (typeof romanceStatuses)[number];
export type Stage = (typeof stages)[number];
/** Minimum scores each stage requires; the backend enforces the same values. */
export const promotionMinimums = {
  STRANGER: { familiarity: 0, trust: 0 },
  ACQUAINTANCE: { familiarity: 10, trust: 5 },
  FAMILIAR: { familiarity: 35, trust: 25 },
  CLOSE: { familiarity: 70, trust: 60 },
} as const satisfies Record<Stage, { familiarity: number; trust: number }>;
export type Mood = (typeof moods)[number];
export type StateMode = (typeof stateModes)[number];
export interface StateView {
  characterId: string;
  relationship: {
    familiarity: number;
    trust: number;
    stage: Stage;
    updatedAt: string;
    version: number;
  };
  emotion: {
    mood: Mood;
    intensity: number;
    updatedAt: string;
    version: number;
  };
  settings: {
    mode: StateMode;
    version: number;
    basicProgressionEnabled: boolean;
    basicProgressionEffective: boolean;
  };
  romance: {
    enabled: boolean;
    disposition: Disposition;
    /** How feelings show once romance develops; AUTO follows the personality. */
    style: RomanceStyle;
    affection: number;
    status: RomanceStatus;
    /** When the confession cooldown ends; null when the user may confess now. */
    confessionAvailableAt: string | null;
  };
}
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const version = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const score = (v: unknown): v is number => version(v) && v <= 100;
const date = (v: unknown): v is string =>
  typeof v === "string" && Number.isFinite(Date.parse(v));
export function stateView(value: unknown): StateView {
  if (
    !object(value) ||
    !isId(value.characterId) ||
    !object(value.relationship) ||
    !object(value.emotion) ||
    !object(value.settings) ||
    !object(value.romance)
  )
    throw new Error("Invalid character state");
  const r = value.relationship,
    e = value.emotion,
    s = value.settings,
    m = value.romance;
  if (
    !score(r.familiarity) ||
    !score(r.trust) ||
    !stages.includes(r.stage as Stage) ||
    !version(r.version) ||
    !date(r.updatedAt) ||
    !moods.includes(e.mood as Mood) ||
    !score(e.intensity) ||
    !version(e.version) ||
    !date(e.updatedAt) ||
    (e.mood === "NEUTRAL") !== (e.intensity === 0) ||
    !stateModes.includes(s.mode as StateMode) ||
    !version(s.version) ||
    typeof s.basicProgressionEnabled !== "boolean" ||
    typeof s.basicProgressionEffective !== "boolean" ||
    s.basicProgressionEffective !==
      (s.basicProgressionEnabled && s.mode !== "OFF") ||
    typeof m.enabled !== "boolean" ||
    !dispositions.includes(m.disposition as Disposition) ||
    !romanceStyles.includes(m.style as RomanceStyle) ||
    !score(m.affection) ||
    !romanceStatuses.includes(m.status as RomanceStatus) ||
    (!m.enabled && m.status !== "NONE") ||
    (m.confessionAvailableAt != null && !date(m.confessionAvailableAt))
  )
    throw new Error("Invalid character state");
  return {
    characterId: value.characterId,
    relationship: {
      familiarity: r.familiarity,
      trust: r.trust,
      stage: r.stage as Stage,
      version: r.version,
      updatedAt: r.updatedAt,
    },
    emotion: {
      mood: e.mood as Mood,
      intensity: e.intensity,
      version: e.version,
      updatedAt: e.updatedAt,
    },
    settings: {
      mode: s.mode as StateMode,
      version: s.version,
      basicProgressionEnabled: s.basicProgressionEnabled,
      basicProgressionEffective: s.basicProgressionEffective,
    },
    romance: {
      enabled: m.enabled,
      disposition: m.disposition as Disposition,
      style: m.style as RomanceStyle,
      affection: m.affection,
      status: m.status as RomanceStatus,
      confessionAvailableAt: (m.confessionAvailableAt as string | null) ?? null,
    },
  };
}

/**
 * The chat's confession option for a read state: hidden without romance or while dating, "cooldown" while the
 * read reported a future end (the server only sends one then), otherwise "ready". The server still decides.
 */
export function confessionOption(
  state: StateView | null | undefined,
): "hidden" | "cooldown" | "ready" {
  const romance = state?.romance;
  if (!romance?.enabled || romance.status === "DATING") return "hidden";
  return romance.confessionAvailableAt ? "cooldown" : "ready";
}
export interface Evaluation {
  id: string;
  status: "queued" | "running" | "completed" | "stale" | "failed";
}
export function evaluations(value: unknown): Evaluation[] {
  if (!Array.isArray(value) || value.length > 1)
    throw new Error("Invalid evaluations");
  return value.map((v) => {
    if (
      !object(v) ||
      !isId(v.id) ||
      !["queued", "running", "completed", "stale", "failed"].includes(
        v.status as string,
      )
    )
      throw new Error("Invalid evaluation");
    return { id: v.id, status: v.status as Evaluation["status"] };
  });
}
export interface StateInput {
  basicProgressionEnabled: boolean;
  romanceEnabled: boolean;
  romanceDisposition: Disposition;
  romanceStyle: RomanceStyle;
  affection: number;
  familiarity: number;
  trust: number;
  stage: Stage;
  mood: Mood;
  intensity: number;
  mode: StateMode;
  relationshipVersion: number;
  emotionVersion: number;
  settingsVersion: number;
}
export type Versions = Pick<
  StateInput,
  "relationshipVersion" | "emotionVersion" | "settingsVersion"
>;
