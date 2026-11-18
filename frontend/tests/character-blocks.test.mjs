import test from "node:test";
import assert from "node:assert/strict";
import {
  characterBlocks,
  blockParagraphs,
} from "../app/features/chat/expression/blocks.ts";
import { parseExpression } from "../app/features/chat/expression/parser.ts";

const blocks = (raw, streaming = false) =>
  characterBlocks(parseExpression(raw), raw, streaming);
const text = (items) =>
  items
    .flatMap((block) => block.segments)
    .map((part) => part.text)
    .join("");

test("alternating narration groups consecutive dialogue paragraphs without changing order or separators", () => {
  const raw =
    "*奏停下来。*\n\n第一段。\n\nSecond paragraph.\n\n*她皱眉。*\n\n不过。\n\n*她偏开视线。*\n\n收下。";
  const result = blocks(raw);
  assert.deepEqual(
    result.map((block) => block.type),
    ["narration", "dialogue", "narration", "dialogue", "narration", "dialogue"],
  );
  assert.equal(
    result[1].segments.map((part) => part.text).join(""),
    "第一段。\n\nSecond paragraph.\n\n",
  );
  assert.equal(text(result), raw.replaceAll("*", ""));
});

test("dialogue-only and narration-only messages do not create empty or per-sentence bubbles", () => {
  assert.deepEqual(
    blocks("One. Two.\n\nThree.").map((block) => block.type),
    ["dialogue"],
  );
  assert.deepEqual(
    blocks("*First action.*\n\n*Another action.*\n\n").map(
      (block) => block.type,
    ),
    ["narration"],
  );
});

test("inline emphasis, links, lists, unsafe markup and code stay literal", () => {
  for (const raw of [
    "Hello *friend*. **Bold**",
    "[link](https://example.test)\n\n- one\n- two",
    "```\n\n*literal code*\n\n```",
    "<img src=x onerror=alert(1)>",
    "*A wave* then ordinary dialogue",
    "「This punctuation is not classification.」",
  ]) {
    assert.deepEqual(
      blocks(raw).map((block) => block.type),
      ["dialogue"],
    );
    assert.equal(text(blocks(raw)), raw);
  }
});

test("structured actions and thoughts are transparent while dialogue segments share a bubble", () => {
  const raw =
    "[[mortis-expression:v1]]\n[action]Wave.[/action][thought]Maybe.[/thought][dialogue]Hello.[/dialogue]\n\n[dialogue]Again.[/dialogue][narration]Night.[/narration]";
  const segments = parseExpression(raw);
  const result = blocks(raw);
  assert.deepEqual(
    result.map((block) => block.type),
    ["narration", "narration", "dialogue", "narration"],
  );
  assert.equal(text(result), segments.map((part) => part.text).join(""));
  assert.equal(result[1].segments[0].type, "thought");
  const malformed = "[[mortis-expression:v1]]\n[action]unfinished";
  assert.equal(text(blocks(malformed)), "[action]unfinished");
  assert.equal(blocks(malformed)[0].type, "dialogue");
});

test("paragraph layout preserves CRLF, code whitespace and boundaries split across parser chunks", () => {
  const segments = [
    { type: "dialogue", text: "第一\r\n" },
    { type: "dialogue", text: "\r\nSecond\nline\n\n    code" },
  ];
  const paragraphs = blockParagraphs(segments);
  assert.equal(paragraphs.filter(Array.isArray).length, 3);
  assert.equal(
    paragraphs
      .map((part) =>
        typeof part === "string" ? part : part.map((s) => s.text).join(""),
      )
      .join(""),
    segments.map((s) => s.text).join(""),
  );
  assert.equal(blocks("x".repeat(9000) + "\n\nHello").length, 1);
});

test("streaming waits for a paragraph boundary and never transiently classifies inline emphasis", () => {
  const inline = "*A wave* then dialogue";
  for (let end = 1; end <= inline.length; end++) {
    assert.equal(
      text(blocks(inline.slice(0, end), true)),
      inline.slice(0, end),
    );
    assert.equal(blocks(inline.slice(0, end), true)[0].type, "dialogue");
  }
  assert.equal(blocks("*她微笑。*", true)[0].type, "dialogue");
  assert.equal(blocks("*她微笑。*\n\n", true)[0].type, "narration");
  assert.equal(blocks("*她微笑。*")[0].type, "narration");
  const raw = "*她微笑。*\n\nHello.\n\n*Unfinished";
  for (let end = 0; end <= raw.length; end++) {
    const prefix = raw.slice(0, end);
    const expected = prefix.includes("\n\n")
      ? prefix.replace("*她微笑。*", "她微笑。")
      : prefix;
    assert.equal(text(blocks(prefix, true)), expected);
  }
});

test("dialogue edge separators stay outside paragraphs without changing text or internal line breaks", () => {
  for (const raw of [
    "\nHello.\n",
    "\r\n\r\nHello.\r\n\r\n",
    " \n    indented\nnext line\n\nSecond paragraph.\n ",
    "\n*inline* [link](https://example.test)\n",
  ]) {
    // Include a parser-chunk boundary inside a CRLF sequence.
    const segments = [
      { type: "dialogue", text: raw.slice(0, 1) },
      { type: "dialogue", text: raw.slice(1) },
    ];
    const parts = blockParagraphs(segments, true);
    const paragraphs = parts
      .filter(Array.isArray)
      .map((part) => part.map((segment) => segment.text).join(""));
    assert.ok(
      paragraphs.every(
        (part) =>
          !part.startsWith("\n") &&
          !part.startsWith("\r\n") &&
          !part.endsWith("\n"),
      ),
    );
    assert.equal(
      parts
        .map((part) =>
          typeof part === "string"
            ? part
            : part.map((segment) => segment.text).join(""),
        )
        .join(""),
      raw,
    );
    if (raw.includes("indented"))
      assert.deepEqual(paragraphs, [
        "    indented\nnext line",
        "Second paragraph.",
      ]);
  }
  assert.equal(
    blockParagraphs([{ type: "narration", text: "\nUnchanged.\n" }])[0][0].text,
    "\nUnchanged.\n",
  );
});
