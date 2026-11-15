import test from "node:test";
import assert from "node:assert/strict";
import { memory, settings } from "../app/features/memories/model.ts";
const sample = {
  id: "00000000-0000-0000-0000-000000000001",
  characterId: "00000000-0000-0000-0000-000000000002",
  conversationId: null,
  category: "USER_PREFERENCE",
  content: "Likes music",
  source: "AUTO",
  createdAt: "2026-11-14T00:00:00Z",
  updatedAt: "2026-11-14T00:00:00Z",
};
test("memory DTOs preserve category source and provenance while excluding unknown data", () => {
  assert.deepEqual(memory({ ...sample, privateField: "hidden" }), sample);
  assert.deepEqual(settings({ autoExtraction: false }), {
    autoExtraction: false,
    extractionMode: "OFF",
  });
});
test("memory response validation rejects invalid ownership identifiers content enums timestamps and settings", () => {
  for (const value of [
    null,
    { ...sample, id: "bad" },
    { ...sample, characterId: "bad" },
    { ...sample, conversationId: "bad" },
    { ...sample, content: " " },
    { ...sample, content: "x".repeat(1001) },
    { ...sample, category: "UNKNOWN" },
    { ...sample, source: "UNKNOWN" },
    { ...sample, updatedAt: "bad" },
  ])
    assert.throws(() => memory(value));
  for (const value of [null, {}, { autoExtraction: "true" }])
    assert.throws(() => settings(value));
});

test("legacy extraction settings never opt into paid mode and explicit modes are validated", () => {
  assert.deepEqual(settings({ autoExtraction: true }), {
    autoExtraction: true,
    extractionMode: "RULE_BASED",
  });
  assert.deepEqual(
    settings({ autoExtraction: true, extractionMode: "LLM_ASSISTED" }),
    { autoExtraction: true, extractionMode: "LLM_ASSISTED" },
  );
  assert.throws(() =>
    settings({ autoExtraction: true, extractionMode: "UNKNOWN" }),
  );
});
