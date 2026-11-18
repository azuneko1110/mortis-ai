/** A deliberately small, read-only Markdown subset. Never interpret HTML. */
export type Inline = { kind: "text" | "code" | "strong" | "em"; text: string };
export type Block =
  | { kind: "paragraph" | "quote" | "code"; text: string }
  | { kind: "heading"; text: string; level: number }
  | { kind: "list"; items: string[]; ordered: boolean; start: number };

export function inlineMarkdown(text: string): Inline[] {
  const result: Inline[] = [];
  const pattern =
    /(`+)([^`\n]+)\1|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|_([^_\n]+)_/g;
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    // Escaped markers and underscores inside words remain literal.
    const before = text[match.index - 1];
    const after = text[match.index + match[0].length];
    if (
      before === "\\" ||
      (match[0][0] === "_" &&
        /[\p{L}\p{N}]/u.test((before ?? "") + (after ?? "")))
    )
      continue;
    if (match.index > offset)
      result.push({ kind: "text", text: text.slice(offset, match.index) });
    result.push({
      kind: match[1] ? "code" : match[3] || match[4] ? "strong" : "em",
      text: match[2] ?? match[3] ?? match[4] ?? match[5] ?? match[6],
    });
    offset = match.index + match[0].length;
  }
  if (offset < text.length)
    result.push({ kind: "text", text: text.slice(offset) });
  return result;
}

const heading = /^(#{1,6})\s+(.+)$/;
const bullet = /^\s*([-+*]|\d+[.)])\s+(.+)$/;
const fence = /^\s*(`{3,}|~{3,})[^`~]*$/;
export function documentMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const code = fence.exec(line);
    if (code) {
      let end = i + 1;
      while (
        end < lines.length &&
        !(
          lines[end].trim().startsWith(code[1]) &&
          /^(`+|~+)$/.test(lines[end].trim())
        )
      )
        end++;
      if (end < lines.length) {
        blocks.push({ kind: "code", text: lines.slice(i + 1, end).join("\n") });
        i = end + 1;
      } else {
        blocks.push({ kind: "paragraph", text: lines.slice(i).join("\n") });
        i = lines.length;
      }
      continue;
    }
    const title = heading.exec(line);
    if (title) {
      blocks.push({ kind: "heading", level: title[1].length, text: title[2] });
      i++;
      continue;
    }
    const item = bullet.exec(line);
    if (item) {
      const ordered = /^\d/.test(item[1]);
      const items = [item[2]];
      i++;
      while (i < lines.length) {
        const next = bullet.exec(lines[i]);
        if (!next || /^\d/.test(next[1]) !== ordered) break;
        items.push(next[2]);
        i++;
      }
      blocks.push({
        kind: "list",
        items,
        ordered,
        start: ordered ? parseInt(item[1], 10) : 1,
      });
      continue;
    }
    if (/^> ?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^> ?/.test(lines[i]))
        quote.push(lines[i++].replace(/^> ?/, ""));
      blocks.push({ kind: "quote", text: quote.join("\n") });
      continue;
    }
    const paragraph = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !heading.test(lines[i]) &&
      !bullet.test(lines[i]) &&
      !fence.test(lines[i]) &&
      !/^> ?/.test(lines[i])
    )
      paragraph.push(lines[i++]);
    blocks.push({ kind: "paragraph", text: paragraph.join("\n") });
  }
  return blocks;
}
