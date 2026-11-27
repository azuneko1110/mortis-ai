import type { DisplaySegment } from "./presentation.ts";
export interface CharacterBlock {
  type: "dialogue" | "narration";
  segments: DisplaySegment[];
}

export function groupBlocks(
  parts: readonly DisplaySegment[],
): CharacterBlock[] {
  const blocks: CharacterBlock[] = [];
  const leading: DisplaySegment[] = [];
  let lastKind: DisplaySegment["type"] | undefined;
  for (const part of parts) {
    const last = blocks.at(-1);
    if (!part.text.trim()) {
      (last?.segments ?? leading).push(part);
      continue;
    }
    const type =
      part.type === "dialogue" || part.type === "literal"
        ? "dialogue"
        : "narration";
    // Explicit narrative type boundaries retain a visual break even when the
    // structured source has no whitespace between closing and opening tags.
    const sameNarrativeType = lastKind === part.type;
    lastKind = part.type;
    if (last?.type === type && (type === "dialogue" || sameNarrativeType))
      last.segments.push(part);
    else blocks.push({ type, segments: [...leading.splice(0), part] });
  }
  if (!blocks.length && leading.length)
    blocks.push({ type: "dialogue", segments: leading });
  return blocks;
}

/** Preserve exact separators and segment labels across bounded parser chunks. */
export function blockParagraphs(
  segments: readonly DisplaySegment[],
  separateEdgeBreaks = false,
): (string | DisplaySegment[])[] {
  const text = segments.map((segment) => segment.text).join("");
  // Dialogue tags often wrap their body in newlines. Keep those separators in
  // the DOM, outside pre-wrap paragraphs, so they cannot add empty line boxes.
  const separators = separateEdgeBreaks
    ? /(^(?:[ \t]*\r?\n)+|(?:\r?\n[ \t]*)+$|\r?\n(?:[ \t]*\r?\n)+)/
    : /(\r?\n(?:[ \t]*\r?\n)+)/;
  let start = 0,
    index = 0,
    offset = 0;
  return text.split(separators).map((part) => {
    const end = start + part.length;
    const pieces: DisplaySegment[] = [];
    const visible = !!part.trim();
    while (index < segments.length && offset < end) {
      const segment = segments[index];
      const boundary = offset + segment.text.length;
      const from = Math.max(start, offset);
      const to = Math.min(end, boundary);
      if (visible && from < to)
        pieces.push({
          type: segment.type,
          text: segment.text.slice(from - offset, to - offset),
        });
      if (boundary > end) break;
      index++;
      offset = boundary;
    }
    start = end;
    return visible ? pieces : part;
  });
}
