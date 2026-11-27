import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { characterBlocks } from "../app/features/chat/expression/blocks.ts";
import {
  appendSegments,
  ExpressionParser,
  expressionText,
  parseExpression,
} from "../app/features/chat/expression/parser.ts";

const corpus = JSON.parse(
  await readFile(
    new URL(
      "../../backend/src/test/resources/expression/response-source-v1.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

function blocks(segments, source, streaming) {
  return characterBlocks(segments, source, streaming).map((block) => ({
    type: block.type,
    text: expressionText(block.segments),
  }));
}

for (const fixture of corpus.cases) {
  test(`Step 1 presentation baseline: ${fixture.id}`, () => {
    const {
      source,
      observedBlocks,
      observedPreviewBlocks = observedBlocks,
    } = fixture;
    assert.deepEqual(
      blocks(parseExpression(source), source, false),
      observedBlocks,
    );

    // Include splits inside CRLF, tag names and UTF-16 surrogate pairs.
    for (let split = 0; split <= source.length; split++) {
      const parser = new ExpressionParser();
      const committed = appendSegments(
        parser.push(source.slice(0, split)),
        parser.push(source.slice(split)),
      );
      assert.deepEqual(
        blocks(appendSegments(committed, parser.preview()), source, true),
        observedPreviewBlocks,
      );
      assert.deepEqual(
        blocks(appendSegments(committed, parser.finish()), source, false),
        observedBlocks,
      );
    }
  });
}
