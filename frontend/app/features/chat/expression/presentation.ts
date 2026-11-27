// Offsets are UTF-16 indices in the accompanying exact source string.
export type DisplayType =
  "dialogue" | "action" | "narration" | "thought" | "literal";
export type PresentationMode = "character" | "generic";
export interface BodySpan {
  type: DisplayType;
  start: number;
  end: number;
}
export interface Presentation {
  mode: PresentationMode;
  segments: BodySpan[];
}
export interface DisplaySegment {
  type: DisplayType;
  text: string;
}
export interface PresentationPatch {
  from: number;
  stable: number;
  segments: BodySpan[];
}

const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object";
const integer = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v);
export const isMode = (v: unknown): v is PresentationMode =>
  v === "character" || v === "generic";

function spans(
  value: unknown,
  previousEnd: number,
  length: number,
): BodySpan[] {
  if (!Array.isArray(value) || value.length > length + 1)
    throw Error("Invalid presentation spans");
  return value.map((tuple) => {
    if (!Array.isArray(tuple) || tuple.length !== 3)
      throw Error("Invalid presentation span");
    const [type, start, end] = tuple;
    if (
      !["dialogue", "action", "narration", "thought", "literal"].includes(
        type,
      ) ||
      !integer(start) ||
      !integer(end) ||
      start < previousEnd ||
      end < start ||
      end > length
    )
      throw Error("Invalid presentation span");
    previousEnd = end;
    return { type, start, end };
  });
}
export function readPresentation(value: unknown, source: string): Presentation {
  if (!object(value) || !isMode(value.mode))
    throw Error("Invalid message presentation");
  return {
    mode: value.mode,
    segments: spans(value.segments, 0, source.length),
  };
}

/** Verify an append to the immutable prefix and a replacement of the provisional tail. */
export function readPatch(
  value: unknown,
  stable: number,
  stableEnd: number,
  length: number,
): PresentationPatch {
  if (
    !object(value) ||
    value.from !== stable ||
    !integer(value.stable) ||
    value.stable < stable
  )
    throw Error("Invalid presentation revision");
  const segments = spans(value.segments, stableEnd, length);
  if (value.stable > stable + segments.length)
    throw Error("Invalid committed segment count");
  return { from: stable, stable: value.stable, segments };
}

export function displaySegments(
  source: string,
  segments: readonly BodySpan[],
): DisplaySegment[] {
  return segments.map(({ type, start, end }) => ({
    type,
    text: source.slice(start, end),
  }));
}
