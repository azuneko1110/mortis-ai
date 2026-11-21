import test from "node:test";
import assert from "node:assert/strict";
import {
  appendSegments,
  ExpressionParser,
  expressionMarker as h,
  expressionText,
  parseExpression,
  segmentLimit,
} from "../app/features/chat/expression/parser.ts";
import { characterBlocks } from "../app/features/chat/expression/blocks.ts";
import { recoverFinalExpression } from "../app/features/chat/expression/recovery.ts";
import { assessExpression } from "../scripts/score-expression-evaluation.mjs";

const blocks = (raw, streaming = false, segments = parseExpression(raw)) =>
  characterBlocks(segments, raw, streaming);
const text = (items) =>
  items
    .flatMap((block) => block.segments)
    .map((part) => part.text)
    .join("");
// Synthetic wording with the saved R-new structure; private response text is not copied here.
const prefix =
  "[narration]雨落在窗上，房间安静下来。[/narration]\n[action]她收好桌上的谱子。[/action]\n";
const raw = h + prefix + "[dialogue]再坐一会儿吧。🌙";
const expectedText =
  "雨落在窗上，房间安静下来。\n她收好桌上的谱子。\n再坐一会儿吧。🌙";

test("saved R-new shape recovers only the final dialogue for completed and reloaded character presentation", () => {
  const original = raw;
  const parsed = parseExpression(raw);
  const snapshot = structuredClone(parsed);
  parsed.forEach(Object.freeze);
  Object.freeze(parsed);
  const result = blocks(raw, false, parsed);
  assert.deepEqual(
    result.map((block) => block.type),
    ["narration", "narration", "dialogue"],
  );
  assert.deepEqual(result.slice(0, 2), blocks(raw + "[/dialogue]").slice(0, 2));
  assert.equal(result[0].segments[0].type, "narration");
  assert.equal(result[1].segments[0].type, "action");
  assert.equal(text(result), expectedText);
  assert.deepEqual(blocks(raw), result);
  assert.equal(raw, original);
  assert.deepEqual(parsed, snapshot);
  assert.ok(expressionText(parsed).includes("[dialogue]"));
  const score = assessExpression(raw);
  assert.equal(score.canonicalValid, false);
  assert.equal(score.properClosures, false);
  assert.ok(
    score.parsedSegments.some((part) => part.text.includes("[dialogue]")),
  );
});

for (const type of ["dialogue", "action", "narration", "thought"]) {
  test(`one final unclosed ${type} keeps its existing presentation type and all text`, () => {
    const source = h + "[dialogue]之前。[/dialogue]\n" + `[${type}]最后。🌙`;
    const result = blocks(source);
    assert.equal(text(result), "之前。\n最后。🌙");
    assert.equal(result.at(-1).segments.at(-1).type, type);
    assert.equal(
      result.at(-1).type,
      type === "dialogue" ? "dialogue" : "narration",
    );
    assert.equal(assessExpression(source).canonicalValid, false);
    assert.equal(text(blocks(h + `[${type}]最后。🌙`)), "最后。🌙");
  });
}

test("every streaming split matches completion and reload without duplication or opening-label flashes", () => {
  for (let split = 0; split <= raw.length; split++) {
    const parser = new ExpressionParser();
    let content = "",
      committed = [];
    for (const chunk of [raw.slice(0, split), raw.slice(split)]) {
      content += chunk;
      committed = appendSegments(committed, parser.push(chunk));
      const live = blocks(
        content,
        true,
        appendSegments(committed, parser.preview()),
      );
      assert.ok(expectedText.startsWith(text(live)));
      assert.ok(!/\[\/?(?:dialogue|action|narration)\]/.test(text(live)));
    }
    const preview = blocks(
      content,
      true,
      appendSegments(committed, parser.preview()),
    );
    assert.deepEqual(preview, blocks(raw));
    const finished = appendSegments(committed, parser.finish());
    assert.deepEqual(blocks(content, false, finished), preview);
    assert.deepEqual(blocks(content), preview);
  }
  const parser = new ExpressionParser();
  let content = "",
    committed = [];
  for (const chunk of raw.split("")) {
    content += chunk;
    committed = appendSegments(committed, parser.push(chunk));
    assert.ok(
      expectedText.startsWith(
        text(
          blocks(content, true, appendSegments(committed, parser.preview())),
        ),
      ),
    );
  }
  assert.equal(text(blocks(content)), expectedText);
});

test("empty and whitespace-only final segments retain separators without an extra trailing bubble", () => {
  for (const type of ["dialogue", "action", "narration", "thought"]) {
    for (const tail of ["", " ", "\n\t\r\n"]) {
      const source = h + prefix + `[${type}]` + tail;
      assert.equal(text(blocks(source)), text(blocks(h + prefix)) + tail);
      assert.equal(blocks(source).length, 2);
      const parser = new ExpressionParser();
      const committed = parser.push(source);
      assert.deepEqual(
        blocks(source),
        blocks(source, true, appendSegments(committed, parser.preview())),
      );
      assert.equal(assessExpression(source).canonicalValid, false);
    }
    assert.deepEqual(blocks(h + `[${type}]`), []);
  }
});

const refused = [
  h + "[action]Unclosed earlier[dialogue]Last",
  h + "[action]Wrong[/narration][dialogue]Last",
  h + "[dialogue]Fine[/dialogue]outside[action]Last",
  h + "outside[dialogue]Last",
  h + "[unknown]Unknown[/unknown][dialogue]Last",
  h + prefix + "[dialogue]Last[unknown]text",
  h + prefix + "[dialogue]Last[unknown]text[/unknown]",
  h + prefix + "[dialogue]Last[action]nested",
  h + prefix + "[dialogue]Last[/action]",
  h + prefix + "[dialogue]Last[ action]nested",
  h + prefix + "[dialogue]Last[/ dialogue]",
  h + prefix + "[dialogue]Last[ /action]",
  h + prefix + "[dialogue]Last[ /",
  h + prefix + "[dialogue]Last[/dialogue]extra",
  h + prefix + "[dialogue]Last[dialogue]second unclosed",
  h + prefix + "[dialogue]Last[/dial",
  h + prefix + "[dialogue]Last[act",
  h + prefix + "[dialogue]Last[",
  h + prefix + "[dialogue]Last[/",
  h + prefix + "[dialogue]Last[ACTION]unknown case",
  h + prefix + "[dialogue]Last" + h,
  h + prefix + "[unknown]Last",
  h + prefix + "[dialogue",
  h + prefix + "[Dialogue]Last",
  h + "[action]" + "x".repeat(segmentLimit + 1) + "[/action][dialogue]Last",
  h + "[action]" + "x".repeat(segmentLimit + 1),
];
for (const [index, source] of refused.entries()) {
  test(`conflicting, malformed or unknown structure ${index + 1} keeps literal fallback`, () => {
    assert.equal(recoverFinalExpression(source), undefined);
    assert.equal(text(blocks(source)), expressionText(parseExpression(source)));
    assert.equal(assessExpression(source).canonicalValid, false);
  });
}

test("literal brackets are preserved and ambiguous tag-like quotations disable recovery", () => {
  const ordinary = h + "[dialogue]保留 [42]、[普通文字]、[] 和右括号 ]。";
  assert.equal(
    text(blocks(ordinary)),
    "保留 [42]、[普通文字]、[] 和右括号 ]。",
  );
  for (const body of [
    "Keep [draft] literally.",
    'Say "[action]" literally.',
    "`[dialogue]`",
    "\\[action]literal",
    "```\n[unknown]literal\n```",
  ]) {
    const source = h + "[dialogue]" + body;
    assert.equal(recoverFinalExpression(source), undefined);
    assert.equal(text(blocks(source)), "[dialogue]" + body);
  }
  for (const source of [
    "User says [dialogue] literally.",
    '"[action]"',
    "[ordinary]",
    "[42]",
    "*Legacy.*\n\nHello.",
  ]) {
    assert.equal(recoverFinalExpression(source), undefined);
  }
});

test("unversioned and differently versioned messages are outside recovery; legacy presentation is unchanged", () => {
  for (const source of [
    "[dialogue]Bare",
    "[action]Bare",
    "[narration]Bare",
    "[dialogue]Saved[/dialogue]",
    "plain",
    " " + raw,
    raw.replace(h, h.replace("\n", "\r\n")),
    raw.replace("v1", "v2"),
  ]) {
    assert.equal(recoverFinalExpression(source), undefined);
  }
  assert.equal(text(blocks("[dialogue]Bare")), "Bare");
  assert.equal(
    text(blocks("[dialogue]Saved[/dialogue]")),
    "[dialogue]Saved[/dialogue]",
  );
  assert.equal(text(blocks("*Legacy.*\n\nHello.")), "Legacy.\n\nHello.");
});

test("fully closed canonical messages and calls without content keep existing parser behavior", () => {
  const closed = raw + "[/dialogue]";
  assert.equal(recoverFinalExpression(closed), undefined);
  assert.equal(assessExpression(closed).canonicalValid, true);
  assert.deepEqual(blocks(raw), blocks(closed));
  assert.equal(
    text(characterBlocks(parseExpression(raw))),
    expressionText(parseExpression(raw)),
  );
  const boundary = h + "[action]" + "🌙".repeat(segmentLimit / 2);
  assert.equal(text(blocks(boundary)), "🌙".repeat(segmentLimit / 2));
});
