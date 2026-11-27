// Compatibility reader for pre-presentation API responses. Canonical layout lives in layout.ts.
import {
  ExpressionParser,
  appendSegments,
  parseExpression,
  expressionMarker,
} from "./parser.ts";
import type { ExpressionSegment } from "./parser.ts";
import { parseNarration } from "./narration.ts";
import { recoverExpression, recoverFinalExpression } from "./recovery.ts";

import { groupBlocks } from "./layout.ts";
export { blockParagraphs } from "./layout.ts";
function legacySegments(
  segments: readonly ExpressionSegment[],
  content?: string,
  streaming = false,
): readonly ExpressionSegment[] {
  return content !== undefined &&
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
}
export function characterBlocks(
  segments: readonly ExpressionSegment[],
  content?: string,
  streaming = false,
) {
  return groupBlocks(legacySegments(segments, content, streaming));
}

/** Compatibility boundary for responses from a server without a presentation contract. */
export function readLegacyMessage(source: string, character: boolean) {
  const parsed = parseExpression(source);
  return character ? legacySegments(parsed, source) : parsed;
}

export class LegacyReplyStream {
  private parser = new ExpressionParser();
  private committed: ExpressionSegment[] = [];

  push(delta: string) {
    this.committed = appendSegments(this.committed, this.parser.push(delta));
  }

  preview(source: string, character: boolean) {
    const parts = appendSegments(this.committed, this.parser.preview());
    return character ? legacySegments(parts, source, true) : parts;
  }
}
