import assert from "node:assert/strict";
import test from "node:test";
import {
  characterReducer,
  normalizeCharacter,
  validateCharacter,
} from "../app/features/characters/state/characterState.ts";
import { characterLimits } from "../app/features/characters/types/character.ts";
import {
  characterStorageKey,
  parseCharacterData,
  readCharacterStorage,
  writeCharacterStorage,
} from "../app/features/characters/services/characterStorage.ts";
import {
  writeConversationStorage,
  readConversationStorage,
} from "../app/features/conversations/services/conversationStorage.ts";

const at = "2026-11-13T12:00:00.000Z";
const later = "2026-11-13T12:00:01.000Z";
const input = {
  name: " Luna ",
  description: " A quiet companion ",
  avatar: "moon",
  personality: " Kind ",
  systemPrompt: " Configuration only ",
};
const character = {
  ...normalizeCharacter(input),
  id: "luna",
  createdAt: at,
  updatedAt: at,
};
const snapshot = (characters) => ({ version: 1, characters });

test("character creation trims all text and rejects duplicate IDs", () => {
  const created = characterReducer([], {
    type: "create",
    character: { ...character, ...input },
  });
  assert.deepEqual(created, [character]);
  assert.equal(
    characterReducer(created, { type: "create", character }),
    created,
  );
});

test("character validation requires a name and enforces each field limit and avatar allowlist", () => {
  assert.equal(validateCharacter({ ...input, name: " \n " }).name, "required");
  for (const [field, limit] of Object.entries(characterLimits)) {
    assert.equal(
      validateCharacter({ ...input, [field]: "x".repeat(limit + 1) })[field],
      "tooLong",
    );
    assert.equal(
      validateCharacter({ ...input, [field]: "x".repeat(limit) })[field],
      undefined,
    );
  }
  assert.equal(
    validateCharacter({ ...input, avatar: "data:image/png;base64,abc" }).avatar,
    "invalidAvatar",
  );
  assert.deepEqual(
    validateCharacter({
      name: "Name",
      description: "",
      avatar: null,
      personality: "",
      systemPrompt: "",
    }),
    {},
  );
});

test("editing preserves identity and creation time while updating supported fields and timestamp", () => {
  const updated = characterReducer([character], {
    type: "update",
    id: character.id,
    input: {
      ...input,
      name: " 星光 ",
      avatar: "flower",
      id: "injected",
      createdAt: later,
    },
    at: later,
  });
  assert.equal(updated[0].id, character.id);
  assert.equal(updated[0].createdAt, at);
  assert.equal(updated[0].updatedAt, later);
  assert.equal(updated[0].name, "星光");
  assert.equal(updated[0].avatar, "flower");
  assert.equal(character.name, "Luna");
  assert.equal(
    characterReducer([character], {
      type: "update",
      id: character.id,
      input: { ...input, name: "" },
      at: later,
    })[0],
    character,
  );
});

test("deletion removes only the specified character", () => {
  const other = { ...character, id: "other" };
  assert.deepEqual(
    characterReducer([character, other], { type: "delete", id: character.id }),
    [other],
  );
});

test("character storage round trips and strips unknown fields without interpreting content", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const literal = {
    ...character,
    systemPrompt: "<script>not executed</script> / 中文",
  };
  assert(writeCharacterStorage(storage, [literal]));
  assert(values.has(characterStorageKey));
  assert.deepEqual(readCharacterStorage(storage), [literal]);
  assert.deepEqual(
    parseCharacterData(snapshot([{ ...literal, unexpected: "drop me" }])),
    [literal],
  );
});

test("invalid, corrupted, duplicate, unsupported, and unbounded stored characters are rejected", () => {
  for (const value of [
    null,
    [],
    { version: 2, characters: [] },
    { version: 1 },
    snapshot([character, character]),
    snapshot([{ ...character, name: " " }]),
    snapshot([{ ...character, avatar: "https://example.com/avatar.png" }]),
    snapshot([{ ...character, description: "x".repeat(501) }]),
    snapshot([{ ...character, updatedAt: "invalid" }]),
    snapshot([{ ...character, createdAt: later }]),
    snapshot([{ ...character, personality: null }]),
  ]) {
    assert.equal(parseCharacterData(value), null);
  }
  assert.equal(readCharacterStorage({ getItem: () => "{broken" }), null);
  assert.equal(readCharacterStorage({ getItem: () => null }), null);
  assert.deepEqual(parseCharacterData(snapshot([])), []);
});

test("unavailable storage and quota failures remain non-fatal", () => {
  const storage = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("quota");
    },
  };
  assert.equal(readCharacterStorage(storage), null);
  assert.equal(writeCharacterStorage(storage, [character]), false);
});

function linkedState() {
  return {
    conversations: [
      {
        id: "a",
        title: "Keep title A",
        characterId: character.id,
        createdAt: at,
        updatedAt: at,
      },
      {
        id: "b",
        title: "Keep title B",
        characterId: character.id,
        createdAt: at,
        updatedAt: at,
      },
      {
        id: "other",
        title: "Other",
        characterId: "other-character",
        createdAt: at,
        updatedAt: at,
      },
      {
        id: "generic",
        title: "Generic",
        characterId: null,
        createdAt: at,
        updatedAt: at,
      },
    ],
    messages: [
      {
        id: "user",
        conversationId: "a",
        role: "user",
        content: "Keep original",
        createdAt: at,
      },
    ],
    activeConversationId: "a",
  };
}

test("character and conversation snapshots remain independent and generic chats need no migration", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const linked = linkedState();
  const state = {
    ...linked,
    conversations: linked.conversations.map((item) => ({
      ...item,
      characterId: null,
    })),
  };
  assert(writeCharacterStorage(storage, [character]));
  assert(writeConversationStorage(storage, state));
  assert.equal(values.size, 2);
  assert.deepEqual(readCharacterStorage(storage), [character]);
  assert.deepEqual(readConversationStorage(storage), state);
});

test("an initial relationship needs whole scores that meet the stage's minimums", () => {
  const check = (initialRelationship) =>
    validateCharacter({ ...input, initialRelationship }).initialRelationship;
  const close = { stage: "CLOSE", familiarity: 70, trust: 60, affection: 0 };
  assert.equal(check(undefined), undefined);
  assert.equal(check(close), undefined);
  for (const change of [
    { familiarity: 69 },
    { trust: 59 },
    { familiarity: 101 },
    { affection: 1.5 },
    { affection: NaN },
    { affection: -1 },
    { stage: "SOULMATE" },
  ])
    assert.equal(check({ ...close, ...change }), "invalidRelationship");
});
