import test from "node:test";
import assert from "node:assert/strict";
import { parseNarration } from "../app/features/chat/expression/narration.ts";
const visible = (text) =>
  parseNarration(text)
    .map((part) => part.text)
    .join("");

test("standalone narration preserves Unicode, line breaks, whitespace and paragraph separation", () => {
  const raw = "*奏稍稍皱了皱眉。*\n\n「哈？」\n\n*She smiles.\n彼女は笑う。🌙*";
  assert.deepEqual(
    parseNarration(raw)
      .filter((p) => p.narration)
      .map((p) => p.text),
    ["奏稍稍皱了皱眉。", "She smiles.\n彼女は笑う。🌙"],
  );
  assert.equal(
    visible(raw),
    "奏稍稍皱了皱眉。\n\n「哈？」\n\nShe smiles.\n彼女は笑う。🌙",
  );
  assert.equal(
    visible("  *A wave.* \r\n \r\nHello"),
    "  A wave. \r\n \r\nHello",
  );
});

test("inline emphasis, bold, lists, quotes, code, escaped delimiters and unfinished text stay literal", () => {
  for (const raw of [
    "Ordinary dialogue",
    "Hello *friend*.",
    "*One* and *two*",
    "**Bold**",
    "***Bold italic***",
    "* list item",
    "* first\n* second",
    "> *Quote*",
    "    *Indented code*",
    "\t*Code*",
    "`*Inline code*`",
    "*Code `x`*",
    "\\*Escaped*",
    "*Escaped\\*",
    "*unclosed",
    "*",
    "**",
    "* spaced *",
    "[link](https://example.test)",
    "# Heading",
    "---",
    "```md\n\n*not narration*\n\n```",
    "~~~\n*not narration*\n~~~",
    "```\n\n*unfinished fence*",
  ]) {
    assert.equal(visible(raw), raw);
    assert.equal(
      parseNarration(raw).some((p) => p.narration),
      false,
      raw,
    );
  }
});

test("fenced blocks stay literal across blank paragraphs and narration resumes after closing", () => {
  const raw =
    "````md\n\n*code*\n\n```\n\n*still code*\n\n````\n\n*Actual narration*";
  assert.deepEqual(
    parseNarration(raw)
      .filter((p) => p.narration)
      .map((p) => p.text),
    ["Actual narration"],
  );
});

test("every streaming prefix stays visible; delimiters are removed only for complete explicit paragraphs", () => {
  const raw = "*她微笑🌙。*\n\n「Hello」\n\n*Another action*";
  for (let end = 0; end <= raw.length; end++) {
    const prefix = raw.slice(0, end);
    for (const part of parseNarration(prefix)) {
      if (part.narration) assert.ok(part.text.trim().length);
    }
    if (end < raw.indexOf("*", 1) + 1) assert.equal(visible(prefix), prefix);
  }
  assert.equal(visible(raw), "她微笑🌙。\n\n「Hello」\n\nAnother action");
  assert.equal(
    visible("*A wave* then ordinary inline text"),
    "*A wave* then ordinary inline text",
  );
  const long = "*" + "中".repeat(4096) + "*";
  assert.equal(visible(long), "中".repeat(4096));
});
