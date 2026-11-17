import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeCharacter,
  validateCharacter,
} from "../app/features/characters/state/characterState.ts";
import { character } from "../app/lib/api/models.ts";
import { charactersApi } from "../app/lib/api/characters.server.ts";
import { parseCharacterData } from "../app/features/characters/services/characterStorage.ts";
import { prepareLegacyImport } from "../app/features/legacy-import/snapshot.ts";

const card = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Luna",
  description: "",
  personality: "",
  systemPrompt: "",
  avatar: null,
  createdAt: "2026-11-13T12:00:00.000Z",
  updatedAt: "2026-11-13T12:00:00.000Z",
};
const examples = [
  { user: " 你好 ", assistant: " 回答 " },
  { user: "Second", assistant: "Reply" },
];

test("example validation accepts old cards and bounded pairs, rejects blank, oversized, NUL and malformed input", () => {
  assert.deepEqual(validateCharacter(card), {});
  assert.deepEqual(validateCharacter({ ...card, exampleDialogues: [] }), {});
  assert.deepEqual(
    validateCharacter({
      ...card,
      exampleDialogues: Array.from({ length: 10 }, () => ({
        user: "u".repeat(1000),
        assistant: "a".repeat(1000),
      })),
    }),
    {},
  );
  for (const value of [
    null,
    {},
    [null],
    [{ user: " ", assistant: "a" }],
    [{ user: "u", assistant: "\n" }],
    [{ user: "u", assistant: 1 }],
    [{ user: "u", assistant: "a".repeat(1001) }],
    [{ user: "u\0", assistant: "a" }],
    Array(11).fill({ user: "u", assistant: "a" }),
  ]) {
    assert.equal(
      validateCharacter({ ...card, exampleDialogues: value }).exampleDialogues,
      "invalidExamples",
    );
    assert.throws(() => character({ ...card, exampleDialogues: value }));
    assert.equal(
      parseCharacterData({
        version: 1,
        characters: [{ ...card, exampleDialogues: value }],
      }),
      null,
    );
  }
});
test("normalization, API decoding and legacy import retain example order without mutating input", () => {
  const normalized = normalizeCharacter({
    ...card,
    exampleDialogues: examples,
  });
  assert.deepEqual(normalized.exampleDialogues, [
    { user: "你好", assistant: "回答" },
    examples[1],
  ]);
  assert.equal(examples[0].user, " 你好 ");
  assert.deepEqual(character(card).exampleDialogues, []);
  const raw = JSON.stringify({
    version: 1,
    characters: [{ ...card, exampleDialogues: examples }],
  });
  assert.deepEqual(
    prepareLegacyImport(raw, null).snapshot.characters[0].exampleDialogues,
    normalized.exampleDialogues,
  );
  // Historical previews must keep the optional field absent, preserving receipt digests.
  assert.equal(
    "exampleDialogues" in
      prepareLegacyImport(
        JSON.stringify({ version: 1, characters: [card] }),
        null,
      ).snapshot.characters[0],
    false,
  );
});
test("character create and update transport include examples but strip metadata", async () => {
  const calls = [];
  const client = {
    request: async (path, parse, options) => {
      calls.push({ path, options });
      return parse({ ...card, ...options.body });
    },
  };
  await charactersApi.create(
    { ...card, exampleDialogues: examples },
    undefined,
    client,
  );
  await charactersApi.update(
    card.id,
    { ...card, exampleDialogues: [] },
    undefined,
    client,
  );
  assert.deepEqual(
    calls.map(({ options }) => options.body.exampleDialogues),
    [examples, []],
  );
  assert.deepEqual(
    calls.map(({ options }) => options.method),
    ["POST", "PUT"],
  );
  assert.equal("id" in calls[0].options.body, false);
});
