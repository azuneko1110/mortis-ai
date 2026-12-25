import { isId } from "../../lib/api/models.ts";
import { instantKey } from "../../lib/api/instant.ts";

export interface GalleryImage {
  id: string;
  contentType: string;
  width: number;
  height: number;
  createdAt: string;
  /** The current account uploaded it or is an administrator. */
  canDelete: boolean;
}
export interface GalleryPage {
  items: GalleryImage[];
  nextCursor: string | null;
  total: number;
  /** The requested image when it lies outside this page. */
  focused: GalleryImage | null;
}

export const galleryTypes = ["image/png", "image/jpeg", "image/webp"];
/** Backend upload limit, also enforced by the resource route. */
export const maxGalleryUpload = 10 * 1024 * 1024;

export const galleryImageUrl = (id: string, thumbnail = false) =>
  `/resources/gallery/${encodeURIComponent(id)}${thumbnail ? "?variant=thumbnail" : ""}`;

const size = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 4096;

export function galleryImage(raw: unknown): GalleryImage {
  const v = raw as GalleryImage;
  if (
    !v ||
    !isId(v.id) ||
    !galleryTypes.includes(v.contentType) ||
    !size(v.width) ||
    !size(v.height) ||
    typeof v.createdAt !== "string" ||
    !Number.isFinite(Date.parse(v.createdAt)) ||
    typeof v.canDelete !== "boolean"
  )
    throw new Error("Invalid gallery image");
  return {
    id: v.id,
    contentType: v.contentType,
    width: v.width,
    height: v.height,
    createdAt: v.createdAt,
    canDelete: v.canDelete,
  };
}

export function galleryPage(raw: unknown): GalleryPage {
  const v = raw as GalleryPage;
  if (
    !v ||
    !Array.isArray(v.items) ||
    v.items.length > 50 ||
    !Number.isInteger(v.total) ||
    v.total < 0 ||
    !(
      v.nextCursor === null ||
      (typeof v.nextCursor === "string" &&
        v.nextCursor.length > 0 &&
        v.nextCursor.length <= 80)
    )
  )
    throw new Error("Invalid gallery page");
  return {
    items: v.items.map(galleryImage),
    nextCursor: v.nextCursor,
    total: v.total,
    focused: v.focused == null ? null : galleryImage(v.focused),
  };
}

type Loaded = Pick<GalleryPage, "items" | "nextCursor" | "total">;

/**
 * Applies a refreshed first page without dropping the pages already scrolled through, so returning to the tab does
 * not move the gallery. Older loaded images are kept only while they still connect to the new page.
 */
export function refreshFirstPage(loaded: Loaded, first: GalleryPage): Loaded {
  const fresh = {
    items: first.items,
    nextCursor: first.nextCursor,
    total: first.total,
  };
  const last = first.items.at(-1);
  if (!first.nextCursor || !last) return fresh;
  const known = new Set(loaded.items.map((item) => item.id));
  if (!first.items.some((item) => known.has(item.id))) return fresh;
  const edge = instantKey(last.createdAt);
  const older = loaded.items.filter((item) => {
    const key = instantKey(item.createdAt);
    return key < edge || (key === edge && item.id < last.id);
  });
  return older.length === 0
    ? fresh
    : {
        items: [...first.items, ...older],
        nextCursor: loaded.nextCursor,
        total: first.total,
      };
}

/** Deals images into columns left to right, so reading order follows the list. */
export function dealColumns<T>(items: readonly T[], count: number) {
  const columns = Array.from(
    { length: count },
    () => [] as { item: T; index: number }[],
  );
  items.forEach((item, index) => columns[index % count].push({ item, index }));
  return columns;
}

/** Columns for the width of the gallery itself, which the sidebar narrows. */
export const columnCount = (width: number) =>
  width >= 1200 ? 5 : width >= 900 ? 4 : width >= 560 ? 3 : 2;
