import {
  appendSegments,
  expressionMarker,
  expressionTypes,
  segmentLimit,
} from "./parser.ts";
import type { ExpressionSegment, ExpressionType } from "./parser.ts";

const delimiters = ["[narration]", "[dialogue]", "[action]"];

/** Completed character presentation only. Never repairs the source or parser result.
 * Ambiguous tag-like bracket text disables recovery rather than being reinterpreted.
 */
export function recoverFinalExpression(
  content: string,
): ExpressionSegment[] | undefined {
  if (!content.startsWith(expressionMarker)) return undefined;
  const segments: ExpressionSegment[] = [];
  let cursor = expressionMarker.length;
  while (cursor < content.length) {
    const whitespace = /^\s*/u.exec(content.slice(cursor))![0];
    if (whitespace) segments.push({ type: "dialogue", text: whitespace });
    cursor += whitespace.length;
    const type = expressionTypes.find((value) =>
      content.startsWith(`[${value}]`, cursor),
    );
    if (!type) return undefined;
    const start = cursor + type.length + 2;
    const close = content.indexOf(`[/${type}]`, start);
    const body = content.slice(start, close < 0 ? undefined : close);
    // Known, unknown, partial or nested tag-like syntax is not a missing-final-close case.
    // Ordinary bracket text, e.g. [42] or [普通文字], is retained verbatim.
    if (
      body.length > segmentLimit ||
      /\[\s*(?:\/\s*)?(?:[A-Za-z]|$)/u.test(body)
    )
      return undefined;
    segments.push({ type, text: body });
    if (close < 0) return appendSegments([], segments);
    cursor = close + type.length + 3;
  }
  return undefined; // Fully closed source follows the unchanged canonical parser.
}

/** Display-only recovery for a response beginning with unpaired, line-leading
 * segment labels. This is not an authored format: the versioned, paired format
 * remains canonical. Inline/quoted labels and unversioned paired legacy text
 * stay literal. User messages never pass through character presentation.
 */
export function recoverExpression(
  content: string,
  streaming = false,
): ExpressionSegment[] | undefined {
  if (!delimiters.some((token) => content.startsWith(token))) {
    // Hold only a possible initial delimiter while its chunks arrive.
    return streaming && delimiters.some((token) => token.startsWith(content))
      ? []
      : undefined;
  }
  if (/\[\/(?:narration|dialogue|action)\]/.test(content)) return undefined;

  const segments: ExpressionSegment[] = [];
  let type: ExpressionType = "dialogue";
  let fence: { marker: string; length: number } | undefined;
  const lines = content.split(/(?<=\n)/);
  for (const [index, line] of lines.entries()) {
    let body = line;
    if (!fence) {
      const token = delimiters.find((value) => line.startsWith(value));
      if (token) {
        type = token.slice(1, -1) as ExpressionType;
        body = line.slice(token.length);
      } else if (
        streaming &&
        index === lines.length - 1 &&
        line.length > 0 &&
        delimiters.some((value) => value.startsWith(line))
      ) {
        // A split delimiter must never flash in an existing dialogue bubble.
        continue;
      }
    }
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(body.trimEnd());
    if (delimiter) {
      const [, marker, rest] = delimiter;
      if (!fence) fence = { marker: marker[0], length: marker.length };
      else if (
        marker[0] === fence.marker &&
        marker.length >= fence.length &&
        !rest.trim()
      )
        fence = undefined;
    }
    segments.push({ type, text: body });
  }
  return appendSegments([], segments);
}
