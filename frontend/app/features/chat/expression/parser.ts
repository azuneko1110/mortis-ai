export const expressionMarker = "[[mortis-expression:v1]]\n";
export const segmentLimit = 2048;
export const expressionTypes = [
  "dialogue",
  "action",
  "thought",
  "narration",
] as const;
export type ExpressionType = (typeof expressionTypes)[number];
export interface ExpressionSegment {
  type: ExpressionType;
  text: string;
}
const tokens = expressionTypes.flatMap((type) => [`[${type}]`, `[/${type}]`]);

// Merge small token updates without creating one DOM node per character. No text is discarded.
export function appendSegments(
  previous: readonly ExpressionSegment[],
  added: readonly ExpressionSegment[],
): ExpressionSegment[] {
  const result = previous.slice();
  for (const segment of added) {
    let text = segment.text;
    while (text) {
      const last = result.at(-1);
      const space =
        last?.type === segment.type ? segmentLimit - last.text.length : 0;
      let size = Math.min(text.length, space || segmentLimit);
      if (size < text.length && /[\uD800-\uDBFF]/.test(text[size - 1])) size--;
      // A final surrogate pair needs a new segment if only one code unit fits.
      if (!size) {
        result.push({ type: segment.type, text: "" });
        continue;
      }
      if (space)
        result[result.length - 1] = {
          type: segment.type,
          text: last!.text + text.slice(0, size),
        };
      else result.push({ type: segment.type, text: text.slice(0, size) });
      text = text.slice(size);
    }
  }
  return result;
}

/** Incremental scanner. Internal lookahead/body are bounded independently of total input.
 * Outputs are escaped presentation data; only the version marker enables tag interpretation.
 */
export class ExpressionParser {
  private mode: "header" | "structured" | "plain" = "header";
  private header = "";
  private candidate = "";
  private active: ExpressionType | null = null;
  private body = "";
  private surrogate = "";
  private ended = false;

  push(chunk: string): ExpressionSegment[] {
    if (this.ended) throw new Error("Expression parser already finished");
    let input = this.surrogate + chunk;
    this.surrogate = "";
    if (input.length && /[\uD800-\uDBFF]/.test(input.at(-1)!)) {
      this.surrogate = input.at(-1)!;
      input = input.slice(0, -1);
    }
    const output: ExpressionSegment[] = [];
    const emit = (text: string, type: ExpressionType = "dialogue") => {
      if (text) output.push({ type, text });
    };
    const literal = (text: string) => {
      if (this.active) {
        this.body += text;
        if (this.body.length > segmentLimit) {
          emit(`[${this.active}]` + this.body);
          this.active = null;
          this.body = "";
        }
      } else emit(text);
    };
    for (const char of input) {
      if (this.mode === "header") {
        this.header += char;
        if (this.header === expressionMarker) {
          this.mode = "structured";
          this.header = "";
        } else if (!expressionMarker.startsWith(this.header)) {
          this.mode = "plain";
          emit(this.header);
          this.header = "";
        }
      } else if (this.mode === "plain") emit(char);
      else {
        this.candidate += char;
        while (
          this.candidate &&
          !tokens.some((token) => token.startsWith(this.candidate))
        ) {
          const first = this.candidate.codePointAt(0)!;
          const value = String.fromCodePoint(first);
          literal(value);
          this.candidate = this.candidate.slice(value.length);
        }
        if (tokens.includes(this.candidate)) {
          const token = this.candidate;
          this.candidate = "";
          const closing = token.startsWith("[/");
          const type = token.slice(closing ? 2 : 1, -1) as ExpressionType;
          if (!this.active && !closing) {
            this.active = type;
            this.body = "";
          } else if (this.active === type && closing) {
            emit(this.body, type);
            this.active = null;
            this.body = "";
          } else if (this.active) {
            // Nested or mismatched tags are literal, including the original opening tag.
            emit(`[${this.active}]` + this.body + token);
            this.active = null;
            this.body = "";
          } else emit(token);
        }
      }
    }
    return appendSegments([], output);
  }
  // Provisional active text streams immediately; bounded incomplete delimiters wait for completion.
  preview(): ExpressionSegment[] {
    return this.active && this.body
      ? [{ type: this.active, text: this.body }]
      : [];
  }
  finish(): ExpressionSegment[] {
    if (this.ended) return [];
    this.ended = true;
    const text =
      this.header +
      (this.active ? `[${this.active}]` + this.body : "") +
      this.candidate +
      this.surrogate;
    this.header = this.body = this.candidate = this.surrogate = "";
    this.active = null;
    return appendSegments([], [{ type: "dialogue", text }]);
  }
}
export function parseExpression(text: string): ExpressionSegment[] {
  const parser = new ExpressionParser();
  return appendSegments(parser.push(text), parser.finish());
}
export const expressionText = (segments: readonly ExpressionSegment[]) =>
  segments.map((segment) => segment.text).join("");
