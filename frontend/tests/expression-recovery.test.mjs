import test from "node:test";
import assert from "node:assert/strict";
import { characterBlocks } from "../app/features/chat/expression/blocks.ts";
import {
  ExpressionParser,
  appendSegments,
  parseExpression,
  expressionMarker,
} from "../app/features/chat/expression/parser.ts";

const fixture =
  "[narration]窗外的天色还亮着。\n[dialogue]谢谢。\n[action]她把背带重新搭上肩。\n[dialogue]我先过去了。";
const blocks = (raw, streaming = false, segments = parseExpression(raw)) =>
  characterBlocks(segments, raw, streaming);
const text = (result) =>
  result
    .flatMap((block) => block.segments)
    .map((part) => part.text)
    .join("");

test("reported bare labels recover the existing expression types and boundaries without changing raw content", () => {
  const result = blocks(fixture);
  assert.deepEqual(
    result.map((block) => block.type),
    ["narration", "dialogue", "narration", "dialogue"],
  );
  assert.deepEqual(
    result.flatMap((block) => block.segments),
    [
      { type: "narration", text: "窗外的天色还亮着。\n" },
      { type: "dialogue", text: "谢谢。\n" },
      { type: "action", text: "她把背带重新搭上肩。\n" },
      { type: "dialogue", text: "我先过去了。" },
    ],
  );
  // Recovery is presentation only; the canonical parser still guards legacy text.
  assert.equal(
    parseExpression(fixture)
      .map((part) => part.text)
      .join(""),
    fixture,
  );
});

test("each standalone label and mixed/consecutive sections retain all body text", () => {
  for (const type of ["narration", "dialogue", "action"]) {
    assert.equal(text(blocks(`[${type}]中文🌙`)), "中文🌙");
    assert.equal(blocks(`[${type}]中文🌙`)[0].segments[0].type, type);
  }
  const raw =
    "[dialogue]One.\r\n[dialogue]Two.\r\n[action]\r\n[narration]Night.\n[narration]Quiet.\n[dialogue]Bye.";
  assert.equal(text(blocks(raw)), "One.\r\nTwo.\r\n\r\nNight.\nQuiet.\nBye.");
  assert.deepEqual(
    blocks(raw).map((block) => block.type),
    ["dialogue", "narration", "dialogue"],
  );
  const long = "[action]" + "中🌙".repeat(4000);
  assert.equal(text(blocks(long)), "中🌙".repeat(4000));
});

test("ordinary bracketed words, inline/quoted labels, paired legacy text and code stay literal", () => {
  for (const raw of [
    "普通对话。",
    "Hello [narration] friend, [dialogue] and [action].",
    "The literal labels are:\n[narration]\n[dialogue]\n[action]",
    "「[narration] is a literal word.」",
    '"[action]" is a label.',
    "`[dialogue]`",
    "\\[action]Keep",
    "[unknown]Keep",
    " [action]Indented literal",
    "```\n[action]code\n```",
    "[dialogue]Old[/dialogue][action]Saved[/action]",
    "[action",
    "[ACTION]Uppercase",
    "[narration-ish]Keep",
  ])
    assert.equal(text(blocks(raw)), raw, raw);
  const tagged =
    "[dialogue]Say [action] literally.\n```\n[narration]code\n```\n[action]Wave.";
  assert.equal(
    text(blocks(tagged)),
    "Say [action] literally.\n```\n[narration]code\n```\nWave.",
  );
});

test("malformed labels lose no body text and an unfinished final label stays literal", () => {
  for (const tail of ["[act", "[unknown]Keep", "[Action]Keep", "[/oops]Keep"]) {
    assert.equal(text(blocks("[dialogue]Hello\n" + tail)), "Hello\n" + tail);
  }
  assert.equal(text(blocks("[narration]\n[action]\n[dialogue]")), "\n\n");
});

test("every streaming chunk split matches persisted presentation and partial labels never flash", () => {
  const expected = blocks(fixture);
  for (let split = 0; split <= fixture.length; split++) {
    const parser = new ExpressionParser();
    let committed = [],
      raw = "";
    for (const chunk of [fixture.slice(0, split), fixture.slice(split)]) {
      raw += chunk;
      committed = appendSegments(committed, parser.push(chunk));
      const live = blocks(
        raw,
        true,
        appendSegments(committed, parser.preview()),
      );
      assert.ok(!/\[(?:narration|dialogue|action)\]/.test(text(live)));
    }
    assert.deepEqual(blocks(raw, true, committed), expected);
  }
  // One UTF-16 code unit per event, including splits inside every delimiter.
  let raw = "";
  const parser = new ExpressionParser();
  let committed = [];
  for (const chunk of fixture.split("")) {
    raw += chunk;
    committed = appendSegments(committed, parser.push(chunk));
    const liveText = text(
      blocks(raw, true, appendSegments(committed, parser.preview())),
    );
    assert.ok(!liveText.includes("["), raw);
    assert.ok(text(expected).startsWith(liveText), raw);
  }
  assert.equal(text(blocks("[dialogue]Hello\n[act", true)), "Hello\n");
  assert.equal(text(blocks("[dialogue]Hello\n[act")), "Hello\n[act");
  assert.equal(
    text(blocks("[dialogue]Hello\n[actual", true)),
    "Hello\n[actual",
  );
});

test("canonical paired segments, multiple legacy narration paragraphs and plain dialogue retain behavior", () => {
  const canonical =
    expressionMarker +
    "[narration]Day.[/narration][dialogue]Hi.[/dialogue][action]Wave.[/action]";
  assert.equal(text(blocks(canonical)), "Day.Hi.Wave.");
  assert.deepEqual(
    blocks(canonical).map((part) => part.type),
    ["narration", "dialogue", "narration"],
  );
  const legacy = "*Day.*\n\nHi.\n\n*Wave.*\n\nBye.";
  assert.equal(text(blocks(legacy)), "Day.\n\nHi.\n\nWave.\n\nBye.");
  assert.deepEqual(
    blocks(legacy).map((part) => part.type),
    ["narration", "dialogue", "narration", "dialogue"],
  );
  assert.equal(
    text(blocks("Just dialogue.\n\nAgain.")),
    "Just dialogue.\n\nAgain.",
  );
});
