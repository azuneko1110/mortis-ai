import { isId } from "../../lib/api/models.ts";
export const categories = [
  "CHARACTER",
  "LOCATION",
  "EVENT",
  "ORGANIZATION",
  "OTHER",
] as const;
export const canonTypes = ["CANON", "HEADCANON", "ALTERNATE_UNIVERSE"] as const;
export const activationModes = ["KEYWORD", "ALWAYS"] as const;
export interface LoreInput {
  name: string;
  content: string;
  keywords: string[];
  category: (typeof categories)[number];
  canonType: (typeof canonTypes)[number];
  activationMode: (typeof activationModes)[number];
  priority: number;
  enabled: boolean;
  version?: number;
}
export interface LoreEntry extends LoreInput {
  id: string;
  characterId: string;
  createdAt: string;
  updatedAt: string;
  version: number;
}
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
export function readLoreInput(form: URLSearchParams): LoreInput {
  const input = {
    name: form.get("name")?.trim() ?? "",
    content: form.get("content")?.trim() ?? "",
    keywords: (form.get("keywords") ?? "")
      .split(/\r?\n/)
      .map((v) => v.trim())
      .filter(Boolean),
    category: form.get("category"),
    canonType: form.get("canonType"),
    activationMode: form.get("activationMode"),
    priority: Number(form.get("priority") ?? 50),
    enabled: form.get("enabled") === "on",
    ...(form.has("version") ? { version: Number(form.get("version")) } : {}),
  };
  validateInput(input);
  return input as LoreInput;
}
function validateInput(v: Record<string, unknown>) {
  if (
    typeof v.name !== "string" ||
    !v.name.trim() ||
    v.name.length > 120 ||
    typeof v.content !== "string" ||
    !v.content.trim() ||
    v.content.length > 8000 ||
    [v.name, v.content].some((value) => value.includes("\0")) ||
    !Array.isArray(v.keywords) ||
    v.keywords.length > 20 ||
    v.keywords.some(
      (k) =>
        typeof k !== "string" ||
        !k.trim() ||
        k.length > 100 ||
        k.includes("\0"),
    ) ||
    !categories.includes(v.category as LoreInput["category"]) ||
    !canonTypes.includes(v.canonType as LoreInput["canonType"]) ||
    !activationModes.includes(
      v.activationMode as LoreInput["activationMode"],
    ) ||
    (v.activationMode === "KEYWORD" && !v.keywords.length) ||
    !Number.isInteger(v.priority) ||
    Number(v.priority) < 0 ||
    Number(v.priority) > 100 ||
    typeof v.enabled !== "boolean" ||
    (v.version !== undefined &&
      (!Number.isSafeInteger(v.version) || Number(v.version) < 0))
  )
    throw new Error("Invalid lore input");
}
export function loreEntry(value: unknown): LoreEntry {
  if (!object(value)) throw new Error("Invalid lore response");
  validateInput(value);
  if (
    !isId(value.id) ||
    !isId(value.characterId) ||
    !Number.isSafeInteger(value.version) ||
    ![value.createdAt, value.updatedAt].every(
      (v) => typeof v === "string" && Number.isFinite(Date.parse(v)),
    )
  )
    throw new Error("Invalid lore response");
  return {
    id: value.id,
    characterId: value.characterId,
    name: value.name as string,
    content: value.content as string,
    keywords: value.keywords as string[],
    category: value.category as LoreInput["category"],
    canonType: value.canonType as LoreInput["canonType"],
    activationMode: value.activationMode as LoreInput["activationMode"],
    priority: value.priority as number,
    enabled: value.enabled as boolean,
    version: value.version as number,
    createdAt: value.createdAt as string,
    updatedAt: value.updatedAt as string,
  };
}
export interface Activation {
  id: string;
  name: string;
  reason: "KEYWORD" | "ALWAYS";
  priority: number;
  characters: number;
  exclusion: "ENTRY_LIMIT" | "BUDGET" | null;
}
export interface Preview {
  json: string | null;
  used: number;
  budget: number;
  included: Activation[];
  excluded: Activation[];
}
export function preview(value: unknown): Preview {
  if (
    !object(value) ||
    !(value.json === null || typeof value.json === "string") ||
    !Number.isSafeInteger(value.used) ||
    !Number.isSafeInteger(value.budget) ||
    Number(value.used) < 0 ||
    Number(value.used) > Number(value.budget) ||
    Number(value.budget) > 3000
  )
    throw new Error("Invalid preview");
  for (const key of ["included", "excluded"]) {
    const rows = value[key];
    if (
      !Array.isArray(rows) ||
      rows.some(
        (row) =>
          !object(row) ||
          !isId(row.id) ||
          typeof row.name !== "string" ||
          !activationModes.includes(row.reason as Activation["reason"]) ||
          !Number.isInteger(row.priority) ||
          Number(row.priority) < 0 ||
          Number(row.priority) > 100 ||
          !Number.isInteger(row.characters) ||
          Number(row.characters) < 0 ||
          ![null, "BUDGET", "ENTRY_LIMIT"].includes(
            row.exclusion as string | null,
          ),
      )
    )
      throw new Error("Invalid preview");
  }
  return value as unknown as Preview;
}
