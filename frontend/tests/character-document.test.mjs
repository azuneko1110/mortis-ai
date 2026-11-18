import assert from "node:assert/strict";
import test from "node:test";
import {
  documentMarkdown,
  inlineMarkdown,
} from "../app/features/characters/document/markdown.ts";

test("character documents retain paragraph order, CJK line breaks, headings and list order", () => {
  assert.deepEqual(
    documentMarkdown(
      "## 背景\n\n你好\nこんにちは\n\n- First\n- Second\n\n3. Third\n4. Fourth",
    ),
    [
      { kind: "heading", level: 2, text: "背景" },
      { kind: "paragraph", text: "你好\nこんにちは" },
      { kind: "list", ordered: false, start: 1, items: ["First", "Second"] },
      { kind: "list", ordered: true, start: 3, items: ["Third", "Fourth"] },
    ],
  );
});
test("inline formatting recognizes emphasis and code while incomplete syntax stays literal", () => {
  assert.deepEqual(inlineMarkdown("**Bold** *柔らかい* `code` tail*"), [
    { kind: "strong", text: "Bold" },
    { kind: "text", text: " " },
    { kind: "em", text: "柔らかい" },
    { kind: "text", text: " " },
    { kind: "code", text: "code" },
    { kind: "text", text: " tail*" },
  ]);
  assert.deepEqual(inlineMarkdown("name_with_underscores"), [
    { kind: "text", text: "name_with_underscores" },
  ]);
});
test("code is preserved and unsupported or unsafe syntax stays inert text", () => {
  assert.deepEqual(
    documentMarkdown("```html\n<script>secret()</script>\n```"),
    [{ kind: "code", text: "<script>secret()</script>" }],
  );
  for (const text of [
    "<img src=x onerror=alert(1)>",
    "[click](javascript:alert(1))",
    "![remote](https://example.test/private)",
    "```\nunfinished",
    "| raw | table |",
  ])
    assert.deepEqual(documentMarkdown(text), [{ kind: "paragraph", text }]);
  assert.deepEqual(documentMarkdown("> quoted\n> second line"), [
    { kind: "quote", text: "quoted\nsecond line" },
  ]);
});
