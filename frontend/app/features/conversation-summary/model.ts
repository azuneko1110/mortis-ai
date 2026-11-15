import { isId } from "../../lib/api/models.ts";
export const summaryModes = ["OFF", "MANUAL"] as const;
export type SummaryMode = (typeof summaryModes)[number];
export interface Summary {
  conversationId: string;
  text: string;
  coveredThrough: number;
  coveredMessageCount: number;
  version: number;
  mode: SummaryMode;
  source: "NONE" | "MANUAL" | "AI";
  updatedAt: string;
  eligibleOlderTurns: number;
  recentTurns: number;
  minTurns: number;
  maxCharacters: number;
}
const number = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
export function summary(value: unknown): Summary {
  if (!value || typeof value !== "object") throw new Error("Invalid summary");
  const v = value as Record<string, unknown>;
  if (
    !isId(v.conversationId) ||
    typeof v.text !== "string" ||
    v.text.length > 3000 ||
    ![
      v.coveredThrough,
      v.coveredMessageCount,
      v.version,
      v.eligibleOlderTurns,
      v.recentTurns,
      v.minTurns,
      v.maxCharacters,
    ].every(number) ||
    !summaryModes.includes(v.mode as SummaryMode) ||
    !["NONE", "MANUAL", "AI"].includes(v.source as string) ||
    typeof v.updatedAt !== "string" ||
    !Number.isFinite(Date.parse(v.updatedAt))
  )
    throw new Error("Invalid summary");
  return {
    conversationId: v.conversationId,
    text: v.text,
    coveredThrough: v.coveredThrough as number,
    coveredMessageCount: v.coveredMessageCount as number,
    version: v.version as number,
    mode: v.mode as SummaryMode,
    source: v.source as Summary["source"],
    updatedAt: v.updatedAt,
    eligibleOlderTurns: v.eligibleOlderTurns as number,
    recentTurns: v.recentTurns as number,
    minTurns: v.minTurns as number,
    maxCharacters: v.maxCharacters as number,
  };
}
export interface SummaryJob {
  id: string;
  status: "queued" | "running" | "completed" | "stale" | "failed";
}
export function summaryJobs(value: unknown): SummaryJob[] {
  if (!Array.isArray(value) || value.length > 1)
    throw new Error("Invalid summary jobs");
  return value.map((v) => {
    if (
      !v ||
      !isId(v.id) ||
      !["queued", "running", "completed", "stale", "failed"].includes(v.status)
    )
      throw new Error("Invalid summary job");
    return { id: v.id, status: v.status as SummaryJob["status"] };
  });
}
