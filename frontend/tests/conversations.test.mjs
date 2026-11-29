import assert from "node:assert/strict";
import test from "node:test";
import {
  conversationStorageKey,
  parseConversationData,
  readConversationStorage,
  writeConversationStorage,
} from "../app/features/conversations/services/conversationStorage.ts";

const at = (second) => `2026-11-12T12:00:0${second}.000Z`;
const conversation = (id, second = 0) => ({
  id,
  title: `Chat ${id}`,
  characterId: null,
  createdAt: at(second),
  updatedAt: at(second),
});
const message = (id, conversationId, second, role = "user") => ({
  id,
  conversationId,
  role,
  content: "Original content\n中文",
  createdAt: at(second),
});
const emptyConversationState = {
  conversations: [],
  messages: [],
  activeConversationId: null,
};
const stateWith = (conversations, messages = []) => ({
  conversations,
  messages,
  activeConversationId: conversations.at(-1)?.id ?? null,
});

test("persistence round trips all histories and active selection without changing content", () => {
  const state = stateWith(
    [conversation("b", 1), conversation("a")],
    [message("user", "a", 2)],
  );
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  assert(writeConversationStorage(storage, state));
  assert(values.has(conversationStorageKey));
  assert.deepEqual(readConversationStorage(storage), state);
  assert.equal(JSON.parse(values.get(conversationStorageKey)).version, 1);
});

test("malformed, unsupported, duplicate, orphaned, and invalid timestamp data are rejected", () => {
  const valid = { version: 1, ...stateWith([conversation("a")]) };
  assert.equal(readConversationStorage({ getItem: () => "{broken" }), null);
  assert.equal(readConversationStorage({ getItem: () => null }), null);
  for (const item of [
    null,
    [],
    { ...valid, version: 2 },
    { ...valid, messages: [message("orphan", "missing", 1)] },
    { ...valid, conversations: [conversation("a"), conversation("a")] },
    { ...valid, conversations: [{ ...conversation("a"), title: "   " }] },
    { ...valid, messages: [{ ...message("m", "a", 1), role: "system" }] },
    {
      ...valid,
      messages: [{ ...message("m", "a", 1), createdAt: "not-a-date" }],
    },
    { ...valid, messages: [message("m", "a", 1), message("m", "a", 2)] },
  ])
    assert.equal(parseConversationData(item), null);
  assert.equal(
    parseConversationData({ ...valid, activeConversationId: "missing" })
      .activeConversationId,
    "a",
  );
});

test("unavailable storage and quota failures are safe", () => {
  const blocked = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("quota");
    },
  };
  assert.equal(readConversationStorage(blocked), null);
  assert.equal(
    writeConversationStorage(blocked, emptyConversationState),
    false,
  );
});
