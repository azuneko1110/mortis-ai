import { expressionMarker } from "./parser.ts";
import type { ExpressionSegment } from "./parser.ts";
import { parseNarration } from "./narration.ts";
import { recoverExpression, recoverFinalExpression } from "./recovery.ts";

export interface CharacterBlock {
  type: "dialogue" | "narration";
  segments: ExpressionSegment[];
}

/** Presentation groups only; message identity and persisted text stay untouched. */
export function characterBlocks(
  segments: readonly ExpressionSegment[],
  content?: string,
  streaming = false,
): CharacterBlock[] {
  const parts =
    content !== undefined &&
    !content.startsWith(expressionMarker) &&
    !expressionMarker.startsWith(content)
      ? (recoverExpression(content, streaming) ??
        parseNarration(content, streaming).map((part): ExpressionSegment => ({
          type: part.narration ? "narration" : "dialogue",
          text: part.text,
        })))
      : !streaming && content !== undefined
        ? (recoverFinalExpression(content) ?? segments)
        : segments;
  const blocks: CharacterBlock[] = [];
  const leading: ExpressionSegment[] = [];
  for (const part of parts) {
    const last = blocks.at(-1);
    if (!part.text.trim()) {
      (last?.segments ?? leading).push(part);
      continue;
    }
    const type = part.type === "dialogue" ? "dialogue" : "narration";
    // Explicit narrative type boundaries retain a visual break even when the
    // structured source has no whitespace between closing and opening tags.
    const sameNarrativeType =
      last?.segments.find((segment) => segment.text.trim())?.type === part.type;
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
  segments: readonly ExpressionSegment[],
  separateEdgeBreaks = false,
): (string | ExpressionSegment[])[] {
  const text = segments.map((segment) => segment.text).join("");
  // Dialogue tags often wrap their body in newlines. Keep those separators in
  // the DOM, outside pre-wrap paragraphs, so they cannot add empty line boxes.
  const separators = separateEdgeBreaks
    ? /(^(?:[ \t]*\r?\n)+|(?:\r?\n[ \t]*)+$|\r?\n(?:[ \t]*\r?\n)+)/
    : /(\r?\n(?:[ \t]*\r?\n)+)/;
  let start = 0;
  return text.split(separators).map((part) => {
    const end = start + part.length;
    let offset = 0;
    const pieces: ExpressionSegment[] = [];
    if (part.trim()) {
      for (const segment of segments) {
        const from = Math.max(start, offset),
          to = Math.min(end, offset + segment.text.length);
        if (from < to)
          pieces.push({
            type: segment.type,
            text: segment.text.slice(from - offset, to - offset),
          });
        offset += segment.text.length;
      }
    }
    start = end;
    return part.trim() ? pieces : part;
  });
}
