import { moods } from "../character-state/model.ts";
import { isId } from "../../lib/api/models.ts";
export const portraitSlots = ["DEFAULT", ...moods] as const;
export type PortraitSlot = (typeof portraitSlots)[number];
export type DefaultPortraitEdit = File | "remove" | null;
export interface Portrait {
  id: string;
  characterId: string;
  expression: PortraitSlot;
  originalFilename: string;
  contentType: "image/png";
  fileSize: number;
  width: number;
  height: number;
  createdAt: string;
  updatedAt: string;
}
export interface PortraitView {
  expressionVariantsEnabled: boolean;
  portraits: Portrait[];
  selectedExpression: PortraitSlot | null;
}
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
export function portrait(v: unknown): Portrait {
  if (
    !object(v) ||
    !isId(v.id) ||
    !isId(v.characterId) ||
    !portraitSlots.includes(v.expression as PortraitSlot) ||
    typeof v.originalFilename !== "string" ||
    v.contentType !== "image/png" ||
    !Number.isInteger(v.fileSize) ||
    Number(v.fileSize) < 1 ||
    Number(v.fileSize) > 16777216 ||
    ![v.width, v.height].every(
      (n) => Number.isInteger(n) && Number(n) > 0 && Number(n) <= 4096,
    ) ||
    ![v.createdAt, v.updatedAt].every(
      (d) => typeof d === "string" && Number.isFinite(Date.parse(d)),
    )
  )
    throw new Error("Invalid portrait");
  return {
    id: v.id,
    characterId: v.characterId,
    expression: v.expression as PortraitSlot,
    originalFilename: v.originalFilename,
    contentType: "image/png",
    fileSize: v.fileSize as number,
    width: v.width as number,
    height: v.height as number,
    createdAt: v.createdAt as string,
    updatedAt: v.updatedAt as string,
  };
}
export function portraitView(v: unknown): PortraitView {
  if (
    !object(v) ||
    typeof v.expressionVariantsEnabled !== "boolean" ||
    !Array.isArray(v.portraits) ||
    v.portraits.length > portraitSlots.length ||
    !(
      v.selectedExpression === null ||
      portraitSlots.includes(v.selectedExpression as PortraitSlot)
    )
  )
    throw new Error("Invalid portraits");
  const portraits = v.portraits.map(portrait);
  if (new Set(portraits.map((p) => p.expression)).size !== portraits.length)
    throw new Error("Duplicate portraits");
  if (
    v.selectedExpression !== null &&
    !portraits.some((p) => p.expression === v.selectedExpression)
  )
    throw new Error("Invalid selected portrait");
  return {
    expressionVariantsEnabled: v.expressionVariantsEnabled,
    portraits,
    selectedExpression: v.selectedExpression as PortraitSlot | null,
  };
}
export function portraitUrl(
  portrait: Portrait,
  variant: "original" | "avatar" = "original",
) {
  return `/resources/portraits/${encodeURIComponent(portrait.characterId)}/${portrait.expression}?v=${encodeURIComponent(portrait.id)}${variant === "avatar" ? "&variant=avatar" : ""}`;
}
// Stable logical image route: revalidates via ETag without selecting an emotion.
export function defaultPortraitUrl(characterId: string) {
  if (!isId(characterId)) throw new Error("Invalid character ID");
  return `/resources/portraits/${encodeURIComponent(characterId)}/DEFAULT?variant=avatar`;
}
/** The same route at full size, for covers much larger than a thumbnail. */
export function originalPortraitUrl(characterId: string) {
  return defaultPortraitUrl(characterId).split("?")[0];
}
export function portraitSources(
  view: PortraitView | null | undefined,
  defaultOnly = false,
): string[] {
  if (!view || (!defaultOnly && view.selectedExpression === null)) return [];
  const slots = defaultOnly
    ? ["DEFAULT"]
    : [
        view.expressionVariantsEnabled ? view.selectedExpression : "DEFAULT",
        "DEFAULT",
      ];
  return [
    ...new Set(
      slots.flatMap((slot) => {
        const p = view.portraits.find((p) => p.expression === slot);
        return p ? [portraitUrl(p, "avatar")] : [];
      }),
    ),
  ];
}
/**
 * Full-size portraits for the visual novel stage, best first: the current
 * mood's portrait when expression variants are on, then the server's
 * selection, then the default.
 */
export function stagePortraitSources(
  view: PortraitView | null | undefined,
  mood?: PortraitSlot | null,
): string[] {
  if (!view) return [];
  const slots = view.expressionVariantsEnabled
    ? [mood, view.selectedExpression, "DEFAULT"]
    : ["DEFAULT"];
  return [
    ...new Set(
      slots.flatMap((slot) => {
        const p = slot && view.portraits.find((p) => p.expression === slot);
        return p ? [portraitUrl(p)] : [];
      }),
    ),
  ];
}
/** The default portrait at full size, then its thumbnail. */
export function defaultPortraitSources(
  view: PortraitView | null | undefined,
): string[] {
  const p = view?.portraits.find((p) => p.expression === "DEFAULT");
  return p ? [portraitUrl(p), portraitUrl(p, "avatar")] : [];
}
export function validUpload(file: Pick<File, "size">) {
  return file.size > 0 && file.size <= 5 * 1024 * 1024;
}

export interface PortraitAvatar {
  sources: string[];
  alt: string;
}
