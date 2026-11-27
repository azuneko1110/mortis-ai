import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  groupBlocks,
  blockParagraphs,
} from "../app/features/chat/expression/layout.ts";
import {
  displaySegments,
  readPresentation,
  readPatch,
} from "../app/features/chat/expression/presentation.ts";
const corpus = JSON.parse(
  await readFile(
    new URL(
      "../../backend/src/test/resources/expression/response-source-v1.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
for (const { id, source, canonical } of corpus.cases) {
  test(`Canonical character presentation: ${id}`, () => {
    const segments = canonical.segments.map((s) => [
      s.kind.toLowerCase(),
      s.start,
      s.end,
    ]);
    const view = readPresentation({ mode: "character", segments }, source);
    const parts = displaySegments(source, view.segments);
    assert.deepEqual(
      parts,
      canonical.segments.map((s) => ({
        type: s.kind.toLowerCase(),
        text: s.text,
      })),
    );
    const blocks = groupBlocks(parts);
    assert.deepEqual(
      blocks.flatMap((b) => b.segments),
      parts,
    );
    for (const b of blocks) {
      const paragraphs = blockParagraphs(b.segments, b.type === "dialogue");
      assert.equal(
        paragraphs
          .flat()
          .map((p) => (typeof p === "string" ? p : p.text))
          .join(""),
        b.segments.map((s) => s.text).join(""),
      );
      for (const s of b.segments.filter((s) => s.text.trim()))
        assert.equal(
          b.type,
          ["dialogue", "literal"].includes(s.type) ? "dialogue" : "narration",
        );
    }
  });
}
test("invalid presentation cannot rewrite a committed prefix or slice outside the source", () => {
  const span = ["action", 1, 3];
  for (const patch of [
    { from: 0, stable: 1, segments: [span] },
    { from: 1, stable: 3, segments: [] },
    { from: 1, stable: 1, segments: [span] },
    { from: 1, stable: 1, segments: [["action", 3, 8]] },
  ])
    assert.throws(() => readPatch(patch, 1, 3, 6));
  assert.throws(() =>
    readPresentation(
      { mode: "character", segments: [["unknown", 1, 3]] },
      "abc",
    ),
  );
});

test("generic presentation keeps the deployed reader's opt-in across frontend and backend versions", async () => {
  const { readLegacyMessage } =
    await import("../app/features/chat/expression/blocks.ts");
  for (const { source, segments } of corpus.genericCases) {
    const display = readPresentation({ mode: "generic", segments }, source);
    assert.deepEqual(
      displaySegments(source, display.segments),
      readLegacyMessage(source, false),
    );
  }
});
