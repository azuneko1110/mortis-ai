import { test } from "node:test";
import assert from "node:assert/strict";
import {
  portrait,
  portraitView,
  portraitSources,
  portraitUrl,
  portraitSlots,
  validUpload,
} from "../app/features/portraits/model.ts";
import { moods } from "../app/features/character-state/model.ts";
const id = "12345678-1234-1234-1234-123456789012";
const image = (expression = "DEFAULT", revision = id) => ({
  id: revision,
  characterId: id,
  expression,
  originalFilename: "<img>.png",
  contentType: "image/png",
  fileSize: 100,
  width: 4,
  height: 3,
  createdAt: "2026-11-15T00:00:00Z",
  updatedAt: "2026-11-15T00:00:00Z",
});
test("portrait formats and metadata remain bounded and contain no image data or storage paths", () => {
  assert.deepEqual(
    portrait({ ...image(), storageKey: "private", data: "secret" }),
    image(),
  );
  for (const override of [
    { contentType: "image/svg+xml" },
    { id: "../private" },
    { characterId: "bad" },
    { expression: "UNKNOWN" },
    { fileSize: 16777217 },
    { width: 4097 },
    { height: 0 },
    { createdAt: "bad" },
  ])
    assert.throws(() => portrait({ ...image(), ...override }));
});
test("portrait expressions reuse the existing moods and default is independent", () =>
  assert.deepEqual(portraitSlots, ["DEFAULT", ...moods]));
test("disabled variants always use only the default and retain variant metadata", () => {
  const view = portraitView({
    expressionVariantsEnabled: false,
    portraits: [image(), image("HAPPY")],
    selectedExpression: "DEFAULT",
  });
  assert.equal(view.portraits.length, 2);
  assert.deepEqual(portraitSources(view), [portraitUrl(image(), "avatar")]);
});
test("effective mood selection uses a variant then default without reinterpreting history", () => {
  for (const mood of moods) {
    const view = portraitView({
      expressionVariantsEnabled: true,
      portraits: [image(), image(mood)],
      selectedExpression: mood,
    });
    assert.deepEqual(portraitSources(view), [
      portraitUrl(image(mood), "avatar"),
      portraitUrl(image(), "avatar"),
    ]);
    assert.deepEqual(portraitSources(view, true), [
      portraitUrl(image(), "avatar"),
    ]);
  }
});
test("missing portraits use the existing avatar and missing variants use the default", () => {
  assert.deepEqual(portraitSources(null), []);
  assert.deepEqual(
    portraitSources({
      expressionVariantsEnabled: true,
      portraits: [],
      selectedExpression: null,
    }),
    [],
  );
  assert.deepEqual(
    portraitSources({
      expressionVariantsEnabled: true,
      portraits: [image()],
      selectedExpression: "DEFAULT",
    }),
    [portraitUrl(image(), "avatar")],
  );
});
test("replacements change URLs, removals cannot leave a selected portrait and malformed lists are rejected", () => {
  assert.notEqual(
    portraitUrl(image(), "avatar"),
    portraitUrl(
      image("DEFAULT", "00000000-0000-0000-0000-000000000001"),
      "avatar",
    ),
  );
  for (const value of [
    {
      expressionVariantsEnabled: true,
      portraits: [],
      selectedExpression: "HAPPY",
    },
    {
      expressionVariantsEnabled: "true",
      portraits: [],
      selectedExpression: null,
    },
    {
      expressionVariantsEnabled: false,
      portraits: [image(), image()],
      selectedExpression: "DEFAULT",
    },
  ])
    assert.throws(() => portraitView(value));
});
test("upload byte validation accepts supported sizes and rejects empty or oversized files", () => {
  assert.equal(validUpload({ size: 1 }), true);
  assert.equal(validUpload({ size: 5 * 1024 * 1024 }), true);
  assert.equal(validUpload({ size: 0 }), false);
  assert.equal(validUpload({ size: 5 * 1024 * 1024 + 1 }), false);
});
