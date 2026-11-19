import test from "node:test";
import assert from "node:assert/strict";
import {
  createHintSuppression,
  hintIdentity,
  hintStorageKey,
  hintStorageLimit,
  availableEvents,
} from "../app/features/character-events/hintSuppression.ts";
import { createSummaryReader } from "../app/features/character-events/summaryReader.ts";
const owner = "00000000-0000-0000-0000-000000000001",
  character = "00000000-0000-0000-0000-000000000002",
  other = "00000000-0000-0000-0000-000000000003";
const event = {
  eventId: "practice",
  epoch: 0,
  status: "AVAILABLE",
  available: true,
};
function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
}
function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
test("hint suppression is owner character event and epoch scoped across reloads without content", () => {
  const storage = memoryStorage(),
    cache = createHintSuppression(storage),
    id = hintIdentity(owner, character, event);
  assert.equal(cache.has(id), false);
  cache.remember([id]);
  assert.equal(cache.has(id), true);
  assert.equal(createHintSuppression(storage).has(id), true);
  for (const next of [
    hintIdentity(other, character, event),
    hintIdentity(owner, other, event),
    hintIdentity(owner, character, { ...event, eventId: "another" }),
    hintIdentity(owner, character, { ...event, epoch: 1 }),
  ])
    assert.equal(cache.has(next), false);
  assert.deepEqual(JSON.parse(storage.getItem(hintStorageKey)), [
    [owner, character, "practice", 0],
  ]);
  assert.equal(
    cache.has(
      hintIdentity(owner, character, { ...event, definitionVersion: 2 }),
    ),
    true,
  );
});
test("suppression is bounded rejects malformed identities and tolerates unavailable storage", () => {
  const storage = memoryStorage(),
    cache = createHintSuppression(storage);
  for (let index = 0; index < 200; index++)
    cache.remember([
      hintIdentity(owner, character, { ...event, epoch: index }),
    ]);
  assert.equal(
    JSON.parse(storage.getItem(hintStorageKey)).length,
    hintStorageLimit,
  );
  assert.equal(cache.has(hintIdentity(owner, character, event)), false);
  const blocked = createHintSuppression({
      getItem: () => {
        throw Error("blocked");
      },
      setItem: () => {
        throw Error("blocked");
      },
    }),
    id = hintIdentity(owner, character, event);
  blocked.remember([id]);
  assert.equal(blocked.has(id), true);
  storage.setItem(
    hintStorageKey,
    JSON.stringify([
      [owner, character, "../bad", 0],
      [owner, character, "practice", -1],
      [owner, character, "practice", 1.5],
      null,
    ]),
  );
  assert.equal(createHintSuppression(storage).has(id), false);
  assert.throws(() => hintIdentity("not-an-owner", character, event));
  storage.setItem(hintStorageKey, "not-json");
  assert.equal(createHintSuppression(storage).has(id), false);
});
test("only authoritative AVAILABLE summaries qualify for discovery", () => {
  assert.deepEqual(
    availableEvents([
      event,
      ...["LOCKED", "IN_PROGRESS", "COMPLETED"].map((status) => ({
        ...event,
        status,
        available: false,
      })),
    ]),
    [event],
  );
  assert.deepEqual(availableEvents([]), []);
});
test("dialog and discovery share an in-flight summary read", async () => {
  const pending = deferred(),
    published = [];
  let requests = 0;
  const reader = createSummaryReader({
    fetch: async () => {
      requests++;
      return pending.promise;
    },
    publish: (value) => published.push(value),
    failed: () => assert.fail("unexpected failure"),
  });
  const one = reader.read(),
    two = reader.read();
  assert.equal(one, two);
  assert.equal(requests, 1);
  pending.resolve([event]);
  await one;
  assert.deepEqual(published, [[event]]);
  await reader.read();
  assert.equal(requests, 2); // A later explicit opening performs a fresh read.
});
test("confirmed-state invalidation coalesces and never publishes an older in-flight summary", async () => {
  const first = deferred(),
    second = deferred(),
    published = [];
  let requests = 0;
  const reader = createSummaryReader({
    fetch: () => (++requests === 1 ? first.promise : second.promise),
    publish: (value) => published.push(value),
    failed: () => assert.fail("unexpected failure"),
  });
  const original = reader.read();
  assert.equal(reader.read(true), original);
  assert.equal(reader.read(true), original);
  first.resolve([{ ...event, status: "LOCKED", available: false }]);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(requests, 2);
  assert.deepEqual(published, []);
  second.resolve([event]);
  await original;
  assert.deepEqual(published, [[event]]);
  assert.equal(requests, 2);
});
test("failed reads are unavailable rather than an empty catalog and require another boundary", async () => {
  let requests = 0,
    failures = 0;
  const published = [];
  const reader = createSummaryReader({
    fetch: async () => {
      requests++;
      if (requests === 1) throw Error("offline");
      return [];
    },
    publish: (value) => published.push(value),
    failed: () => failures++,
  });
  await assert.rejects(reader.read());
  assert.equal(requests, 1);
  assert.equal(failures, 1);
  assert.deepEqual(published, []);
  await reader.read();
  assert.deepEqual(published, [[]]);
  assert.equal(requests, 2);
});
test("disposal and expired account scope suppress late summaries", async () => {
  const pending = deferred(),
    scope = new AbortController();
  let published = 0,
    failed = 0;
  const reader = createSummaryReader({
    scope: scope.signal,
    fetch: () => pending.promise,
    publish: () => published++,
    failed: () => failed++,
  });
  const result = assert.rejects(reader.read(), { name: "AbortError" });
  reader.dispose();
  scope.abort();
  pending.resolve([event]);
  await result;
  assert.equal(published, 0);
  assert.equal(failed, 0);
  await assert.rejects(reader.read(), { name: "AbortError" });
});
