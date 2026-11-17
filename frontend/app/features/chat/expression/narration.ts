export interface NarrationPart {
  narration: boolean;
  text: string;
}

/** Presentation only: recognize whole asterisk-emphasis paragraphs, not general Markdown.
 * Keep whitespace, code, inline emphasis and incomplete delimiters literal.
 */
export function parseNarration(text: string): NarrationPart[] {
  let fence: { marker: string; length: number } | undefined;
  return text.split(/(\r?\n(?:[ \t]*\r?\n)+)/).map((part) => {
    let code = Boolean(fence);
    for (const line of part.split(/\r?\n/)) {
      const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (delimiter) {
        code = true;
        const [, marker, rest] = delimiter;
        if (!fence) fence = { marker: marker[0], length: marker.length };
        else if (
          marker[0] === fence.marker &&
          marker.length >= fence.length &&
          !rest.trim()
        )
          fence = undefined;
      }
      if (/^(?: {4}|\t)/.test(line)) code = true;
    }
    const trimmed = part.trim();
    const body = trimmed.slice(1, -1);
    if (
      !code &&
      trimmed.startsWith("*") &&
      trimmed.endsWith("*") &&
      body.length > 0 &&
      body === body.trim() &&
      !/[*`\\]/.test(body)
    ) {
      const start = part.indexOf("*");
      return {
        narration: true,
        text: part.slice(0, start) + body + part.slice(start + trimmed.length),
      };
    }
    return { narration: false, text: part };
  });
}
