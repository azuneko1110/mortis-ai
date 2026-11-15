import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readLoreInput,
  loreEntry,
  preview,
  categories,
  canonTypes,
  activationModes,
} from "../app/features/lore/model.ts";
const form = (overrides) =>
  new URLSearchParams({
    name: " Band ",
    content: " World background ",
    keywords: "CRYCHIC\n春日影",
    category: "ORGANIZATION",
    canonType: "ALTERNATE_UNIVERSE",
    activationMode: "KEYWORD",
    priority: "75",
    enabled: "on",
    ...overrides,
  });
const id = "12345678-1234-1234-1234-123456789012";
test("lore forms retain authored knowledge and selectors while parsing keyword lines and enabled state", () => {
  assert.deepEqual(readLoreInput(form()), {
    name: "Band",
    content: "World background",
    keywords: ["CRYCHIC", "春日影"],
    category: "ORGANIZATION",
    canonType: "ALTERNATE_UNIVERSE",
    activationMode: "KEYWORD",
    priority: 75,
    enabled: true,
  });
  assert.equal(
    readLoreInput(form({ enabled: "", version: "2" })).enabled,
    false,
  );
  for (const category of categories)
    assert.equal(readLoreInput(form({ category })).category, category);
  for (const canonType of canonTypes)
    assert.equal(readLoreInput(form({ canonType })).canonType, canonType);
  assert.deepEqual(activationModes, ["KEYWORD", "ALWAYS"]);
});
test("empty keyword configuration is allowed only for ALWAYS and unsupported semantic activation is rejected", () => {
  assert.deepEqual(
    readLoreInput(form({ activationMode: "ALWAYS", keywords: "" })).keywords,
    [],
  );
  for (const overrides of [
    { keywords: "" },
    { activationMode: "SEMANTIC" },
    { category: "UNKNOWN" },
    { canonType: "OFFICIAL" },
    { priority: "101" },
    { priority: "-1" },
    { priority: "2.5" },
    { version: "-1" },
    { name: "x".repeat(121) },
    { content: "x".repeat(8001) },
    { keywords: Array(21).fill("band").join("\n") },
    { keywords: "x".repeat(101) },
    { content: "x\0" },
  ])
    assert.throws(() => readLoreInput(form(overrides)));
});
test("lore DTO parsing validates scope and version and retains malicious strings as inert plain data", () => {
  const input = readLoreInput(form({ content: "<script>alert(1)</script>" }));
  const value = {
    ...input,
    id,
    characterId: id,
    version: 0,
    createdAt: "2026-11-15T00:00:00Z",
    updatedAt: "2026-11-15T00:00:00Z",
  };
  assert.equal(loreEntry(value).content, input.content);
  for (const override of [
    { id: "bad" },
    { characterId: "bad" },
    { version: undefined },
    { version: -1 },
    { createdAt: "bad" },
    { enabled: "true" },
  ])
    assert.throws(() => loreEntry({ ...value, ...override }));
});
test("preview response validation preserves selected/excluded diagnostics and enforces budget boundaries", () => {
  const value = {
    json: "[]",
    used: 500,
    budget: 3000,
    included: [
      {
        id,
        name: "Band",
        reason: "KEYWORD",
        priority: 50,
        characters: 100,
        exclusion: null,
      },
    ],
    excluded: [
      {
        id,
        name: "Large",
        reason: "ALWAYS",
        priority: 40,
        characters: 8000,
        exclusion: "BUDGET",
      },
    ],
  };
  assert.deepEqual(preview(value), value);
  for (const override of [
    { used: 3001 },
    { budget: 4000 },
    { included: [{ id: "bad" }] },
    { excluded: [{ ...value.excluded[0], reason: "SEMANTIC" }] },
  ])
    assert.throws(() => preview({ ...value, ...override }));
});
