import { test } from "node:test";
import assert from "node:assert/strict";
import {
  prepareLegacyImport,
  readLegacyPreview,
  LegacyDataError,
  maxImportBytes,
} from "../app/features/legacy-import/snapshot.ts";
import { importReceipt } from "../app/features/legacy-import/receipt.ts";
import { legacyData } from "./support/legacy-data.ts";
const prepare = (value) =>
  prepareLegacyImport(
    JSON.stringify(value.characters),
    JSON.stringify(value.history),
  );
const kind = (expected) => (error) =>
  error instanceof LegacyDataError && error.kind === expected;

test("legacy preview maps roles, validates references, and preserves dates, contents, selection and tie order", () => {
  const value = legacyData(),
    copy = structuredClone(value),
    preview = prepare(value);
  assert.equal(preview.activeConversationId, "old-chat");
  assert.equal(preview.snapshot.characters[0].name, "Legacy Luna");
  assert.deepEqual(
    preview.snapshot.messages.map((m) => [m.id, m.role, m.createdAt]),
    [
      ["old-user", "USER", "2026-11-12T12:00:00.000Z"],
      ["old-assistant", "ASSISTANT", "2026-11-12T12:00:00.000Z"],
    ],
  );
  assert.deepEqual(value, copy);
});
test("preview is read-only, uses only legacy keys, and allows a missing independent store", () => {
  const value = legacyData(),
    keys = [];
  const result = readLegacyPreview({
    getItem(key) {
      keys.push(key);
      return key.includes("characters")
        ? JSON.stringify(value.characters)
        : null;
    },
  });
  assert.equal(result.snapshot.conversations.length, 0);
  assert.deepEqual(keys, [
    "mortis-ai:characters:v1",
    "mortis-ai:conversations:v1",
  ]);
});
test("empty and unavailable storage are explicit errors", () => {
  assert.throws(() => prepareLegacyImport(null, null), kind("empty"));
  assert.throws(
    () =>
      readLegacyPreview({
        getItem() {
          throw Error("blocked");
        },
      }),
    kind("storageUnavailable"),
  );
});
test("corrupt JSON, unsupported versions, duplicates, and field limits are rejected", () => {
  assert.throws(
    () => prepareLegacyImport("{bad", null),
    kind("invalidCharacters"),
  );
  for (const modify of [
    (v) => (v.characters.version = 2),
    (v) => v.characters.characters.push(v.characters.characters[0]),
    (v) => (v.characters.characters[0].name = "x".repeat(81)),
  ]) {
    const value = legacyData();
    modify(value);
    assert.throws(() => prepare(value), kind("invalidCharacters"));
  }
  const history = legacyData();
  history.history.messages[0].content = "x".repeat(16001);
  assert.throws(() => prepare(history), kind("invalidHistory"));
});
test("missing character or message parents are rejected without silently detaching data", () => {
  const value = legacyData();
  value.history.conversations[0].characterId = "missing";
  assert.throws(() => prepare(value), kind("references"));
  const other = legacyData();
  other.history.messages[0].conversationId = "missing";
  assert.throws(() => prepare(other), kind("invalidHistory"));
});
test("inconsistent dates and unsupported NUL content are rejected", () => {
  const value = legacyData();
  value.history.messages[0].createdAt = "2020-01-01T00:00:00.000Z";
  assert.throws(() => prepare(value), kind("timestamps"));
  const other = legacyData();
  other.history.messages[0].content = "bad\0text";
  assert.throws(() => prepare(other), kind("invalidHistory"));
});
test("byte and record caps apply before parsing unbounded datasets", () => {
  assert.throws(
    () => prepareLegacyImport(" ".repeat(maxImportBytes + 1), null),
    kind("tooLarge"),
  );
  const value = legacyData();
  value.characters.characters = Array(101).fill(value.characters.characters[0]);
  assert.throws(() => prepare(value), kind("tooLarge"));
});
test("import receipt parser accepts mapped UUIDs and rejects malformed or duplicated mappings", () => {
  const value = {
    fingerprint: "a".repeat(64),
    importedAt: "2026-11-12T12:00:00Z",
    replayed: false,
    adjustedTimestamps: 0,
    characters: [
      { sourceId: "old-character", id: "12345678-1234-1234-1234-123456789012" },
    ],
    conversations: [],
    messages: [],
  };
  assert.deepEqual(importReceipt(value), value);
  for (const bad of [
    { ...value, fingerprint: "bad" },
    { ...value, characters: [...value.characters, ...value.characters] },
    { ...value, adjustedTimestamps: 1 },
  ])
    assert.throws(() => importReceipt(bad));
});

test("receipt must map every submitted source ID before the UI confirms success", () => {
  const preview = prepare(legacyData());
  const incomplete = {
    fingerprint: "a".repeat(64),
    importedAt: "2026-11-12T12:00:00Z",
    replayed: false,
    adjustedTimestamps: 0,
    characters: [],
    conversations: [],
    messages: [],
  };
  assert.throws(() => importReceipt(incomplete, preview.snapshot));
});
