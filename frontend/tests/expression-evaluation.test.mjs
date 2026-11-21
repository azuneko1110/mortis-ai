import test from "node:test";
import assert from "node:assert/strict";
import { assessExpression } from "../scripts/score-expression-evaluation.mjs";
import { expressionMarker as h } from "../app/features/chat/expression/parser.ts";

test("evaluation accepts canonical dialogue and mixed segments through the actual parser", () => {
  for (const body of [
    "[dialogue]Hello.[/dialogue]",
    "[action]Wave.[/action]\n[dialogue]Hello.[/dialogue][narration]Rain.[/narration]",
    "[dialogue][/dialogue][dialogue]Hello [ordinary] words.[/dialogue]",
  ]) {
    const result = assessExpression(h + body);
    assert.equal(result.canonicalValid, true);
    assert.equal(result.properClosures, true);
    assert.equal(result.humanScores.semanticSegmentation, null);
  }
});
test("literal parser fallback is never mistaken for valid structured syntax", () => {
  for (const raw of [
    "Plain legacy text",
    "*Legacy narration*\n\nHi",
    "[action]Bare",
    h + "[action]Unclosed",
    h + "[action]Nested[dialogue]Hi[/dialogue][/action]",
    h + "[action]Wrong[/narration]",
    h + "[unknown]Unknown[/unknown]",
    h + "Prose outside tags",
    h + "[dialogue]Fine[/dialogue]outside",
    h + "[action]" + "x".repeat(2049) + "[/action]",
    h.replace("\n", "\r\n") + "[dialogue]Hi[/dialogue]",
    h + "[dialogue][/dialogue]",
  ])
    assert.equal(assessExpression(raw).canonicalValid, false, raw.slice(0, 80));
});
test("labelled density and thought flags remain separate from human semantic scores", () => {
  const raw = h + "[dialogue]She puts the guitar away.[/dialogue]";
  const result = assessExpression(raw);
  assert.equal(result.canonicalValid, true);
  assert.equal(result.labelledNarrativeFraction, 0);
  assert.equal(result.humanScores.semanticSegmentation, null);
  assert.equal(
    assessExpression(h + "[thought]Fictional thought.[/thought]")
      .thoughtSegmentsPresent,
    true,
  );
});
