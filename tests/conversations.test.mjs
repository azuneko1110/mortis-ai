import assert from "node:assert/strict";
import test from "node:test";
import {
  conversationReducer,
  emptyConversationState,
} from "../app/features/conversations/state/conversationState.ts";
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
const create = (state, id, second = 0) =>
  conversationReducer(state, {
    type: "create",
    conversation: conversation(id, second),
  });
const add = (state, item) =>
  conversationReducer(state, { type: "addMessage", message: item });

test("conversation histories remain isolated when a reply arrives after switching", () => {
  let state = create(emptyConversationState, "a");
  state = add(state, message("a-user", "a", 1));
  state = create(state, "b", 2);
  state = add(state, message("b-user", "b", 3));
  state = add(state, message("a-reply", "a", 4, "assistant"));
  assert.equal(state.activeConversationId, "b");
  assert.deepEqual(
    state.conversations.map((item) => item.id),
    ["a", "b"],
  );
  assert.equal(state.conversations[0].updatedAt, at(4));
  assert.deepEqual(
    state.messages
      .filter((item) => item.conversationId === "a")
      .map((item) => item.id),
    ["a-user", "a-reply"],
  );
  assert.deepEqual(
    state.messages
      .filter((item) => item.conversationId === "b")
      .map((item) => item.id),
    ["b-user"],
  );
});

test("rename trims, rejects blanks, and preserves title snapshots and timestamps", () => {
  const state = create(emptyConversationState, "a");
  assert.equal(
    conversationReducer(state, { type: "rename", id: "a", title: " \n " }),
    state,
  );
  const renamed = conversationReducer(state, {
    type: "rename",
    id: "a",
    title: "  我的对话  ",
  });
  assert.equal(renamed.conversations[0].title, "我的对话");
  assert.equal(renamed.conversations[0].updatedAt, at(0));
  assert.equal(state.conversations[0].title, "Chat a");
});

test("delete removes associated messages, chooses another active chat, and rejects stale replies", () => {
  let state = create(create(emptyConversationState, "a"), "b", 1);
  state = add(state, message("user", "b", 2));
  state = conversationReducer(state, { type: "delete", id: "b" });
  assert.equal(state.activeConversationId, "a");
  assert.equal(state.messages.length, 0);
  assert.equal(add(state, message("late", "b", 3, "assistant")), state);
  state = conversationReducer(state, { type: "delete", id: "a" });
  assert.deepEqual(state, emptyConversationState);
});

test("duplicate IDs and invalid selections cannot corrupt existing state", () => {
  let state = create(emptyConversationState, "a");
  assert.equal(create(state, "a"), state);
  assert.equal(
    conversationReducer(state, { type: "select", id: "missing" }),
    state,
  );
  const item = message("same", "a", 1);
  state = add(state, item);
  assert.equal(add(state, item), state);
});

test("persistence round trips all histories and active selection without changing content", () => {
  let state = create(create(emptyConversationState, "a"), "b", 1);
  state = add(state, message("user", "a", 2));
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
  const valid = { version: 1, ...create(emptyConversationState, "a") };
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
