import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assessExpression,
  scoreDirectory,
} from "../scripts/score-expression-evaluation.mjs";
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

for (const order of [
  ["L-baseline", "L-candidate"],
  ["D-old", "D-new", "R-new", "R-old", "L-old", "L-new"],
]) {
  test(`directory scorer uses the selected ${order.length}-case plan without changing canonical criteria`, async () => {
    const root = await mkdtemp(join(tmpdir(), "expression-score-plan-"));
    try {
      const fixture = { order: [{ id: "not-in-selected-plan" }] };
      await writeFile(
        join(root, "manifest.json"),
        JSON.stringify({ caseOrder: order, fixture }),
      );
      for (const id of order)
        await writeFile(
          join(root, id + ".json"),
          JSON.stringify({
            raw: h + "[dialogue]Hello.[/dialogue]",
            mode: "mock",
          }),
        );
      const rows = await scoreDirectory(root);
      assert.deepEqual(
        rows.map((row) => row.id),
        order,
      );
      assert.ok(rows.every((row) => row.canonicalValid));
      await assert.rejects(scoreDirectory(root), { code: "EEXIST" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}
test("historical manifests retain their existing fixture order", async () => {
  const root = await mkdtemp(join(tmpdir(), "expression-score-legacy-"));
  try {
    await writeFile(
      join(root, "manifest.json"),
      JSON.stringify({ fixture: { order: [{ id: "L-new" }] } }),
    );
    await writeFile(
      join(root, "L-new.json"),
      JSON.stringify({ raw: h + "[dialogue]Unclosed", mode: "mock" }),
    );
    const rows = await scoreDirectory(root);
    assert.equal(rows[0].id, "L-new");
    assert.equal(rows[0].canonicalValid, false);
    assert.equal(
      JSON.parse(await readFile(join(root, "L-new.json"), "utf8")).raw,
      h + "[dialogue]Unclosed",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
