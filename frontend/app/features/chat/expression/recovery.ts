import { appendSegments } from "./parser.ts";
import type { ExpressionSegment, ExpressionType } from "./parser.ts";

const delimiters = ["[narration]", "[dialogue]", "[action]"];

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
