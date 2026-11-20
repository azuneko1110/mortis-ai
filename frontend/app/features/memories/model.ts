import { isId } from "../../lib/api/models.ts";
export const memoryLimit = 200;
export const memoryContentLimit = 1000;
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
    v.content.length > memoryContentLimit ||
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
export const extractionModes = ["OFF", "RULE_BASED", "LLM_ASSISTED"] as const;
export type ExtractionMode = (typeof extractionModes)[number];
export function settings(value: unknown): {
  autoExtraction: boolean;
  extractionMode: ExtractionMode;
} {
  if (
    !value ||
    typeof value !== "object" ||
    !("autoExtraction" in value) ||
    typeof value.autoExtraction !== "boolean"
  )
    throw new Error("Invalid settings");
  const mode =
    "extractionMode" in value
      ? value.extractionMode
      : value.autoExtraction
        ? "RULE_BASED"
        : "OFF";
  if (!extractionModes.includes(mode as ExtractionMode))
    throw new Error("Invalid settings");
  return {
    autoExtraction: value.autoExtraction,
    extractionMode: mode as ExtractionMode,
  };
}
export interface Capabilities {
  semanticEnabled: boolean;
  embeddingModel: string;
  dimensions: number;
  indexed: number;
  total: number;
  jobs: {
    id: string;
    status: "queued" | "running" | "completed" | "failed";
    savedCount: number;
  }[];
}
export function capabilities(value: unknown): Capabilities {
  if (!value || typeof value !== "object")
    throw new Error("Invalid capabilities");
  const v = value as Record<string, unknown>;
  if (
    typeof v.semanticEnabled !== "boolean" ||
    typeof v.embeddingModel !== "string" ||
    ![v.dimensions, v.indexed, v.total].every(
      (x) => typeof x === "number" && Number.isInteger(x) && x >= 0,
    ) ||
    !Array.isArray(v.jobs) ||
    v.jobs.length > 1 ||
    v.jobs.some(
      (j) =>
        !j ||
        !isId(j.id) ||
        !["queued", "running", "completed", "failed"].includes(j.status) ||
        typeof j.savedCount !== "number",
    )
  )
    throw new Error("Invalid capabilities");
  return v as unknown as Capabilities;
}
