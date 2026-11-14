import type { LegacySnapshot } from "./snapshot";
import { isId } from "../../lib/api/models.ts";
export interface IdMapping {
  sourceId: string;
  id: string;
}
export interface ImportReceipt {
  fingerprint: string;
  importedAt: string;
  replayed: boolean;
  adjustedTimestamps: number;
  characters: IdMapping[];
  conversations: IdMapping[];
  messages: IdMapping[];
}
const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
function mappings(v: unknown): v is IdMapping[] {
  if (!Array.isArray(v)) return false;
  const sources = new Set(),
    ids = new Set();
  return v.every((item) => {
    if (
      !object(item) ||
      typeof item.sourceId !== "string" ||
      !item.sourceId.trim() ||
      !isId(item.id) ||
      sources.has(item.sourceId) ||
      ids.has(item.id)
    )
      return false;
    sources.add(item.sourceId);
    ids.add(item.id);
    return true;
  });
}
export function importReceipt(
  v: unknown,
  expected?: LegacySnapshot,
): ImportReceipt {
  if (
    !object(v) ||
    typeof v.fingerprint !== "string" ||
    !/^[a-f0-9]{64}$/.test(v.fingerprint) ||
    typeof v.importedAt !== "string" ||
    !v.importedAt.endsWith("Z") ||
    !Number.isFinite(Date.parse(v.importedAt)) ||
    typeof v.replayed !== "boolean" ||
    !Number.isInteger(v.adjustedTimestamps) ||
    Number(v.adjustedTimestamps) < 0 ||
    !mappings(v.characters) ||
    !mappings(v.conversations) ||
    !mappings(v.messages) ||
    Number(v.adjustedTimestamps) > v.messages.length
  )
    throw new Error("Invalid import receipt");
  if (expected) {
    for (const kind of ["characters", "conversations", "messages"] as const) {
      const entries = v[kind] as IdMapping[];
      const sourceIds = new Set(entries.map((item) => item.sourceId));
      if (
        entries.length !== expected[kind].length ||
        expected[kind].some((item) => !sourceIds.has(item.id))
      )
        throw new Error("Incomplete import receipt");
    }
  }
  return v as unknown as ImportReceipt;
}
