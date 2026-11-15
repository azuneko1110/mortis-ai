import test from "node:test";
import assert from "node:assert/strict";
import {
  summary,
  summaryJobs,
} from "../app/features/conversation-summary/model.ts";
const sample = {
  conversationId: "00000000-0000-0000-0000-000000000001",
  text: "- USER: Earlier plan",
  coveredThrough: 4,
  coveredMessageCount: 8,
  version: 1,
  mode: "MANUAL",
  source: "AI",
  updatedAt: "2026-11-14T00:00:00Z",
  eligibleOlderTurns: 0,
  recentTurns: 9,
  minTurns: 4,
  maxCharacters: 2500,
};
test("summary DTOs preserve coverage and provenance while excluding unknown fields", () => {
  assert.deepEqual(summary({ ...sample, privateField: "secret" }), sample);
  assert.deepEqual(
    summaryJobs([
      { id: sample.conversationId, status: "stale", raw: "private" },
    ]),
    [{ id: sample.conversationId, status: "stale" }],
  );
});
test("summary DTOs reject invalid IDs enums versions timestamps and oversized text", () => {
  for (const value of [
    null,
    {},
    { ...sample, conversationId: "bad" },
    { ...sample, mode: "LLM_ASSISTED" },
    { ...sample, source: "UNKNOWN" },
    { ...sample, version: -1 },
    { ...sample, coveredThrough: 0.5 },
    { ...sample, text: "x".repeat(3001) },
    { ...sample, updatedAt: "bad" },
  ])
    assert.throws(() => summary(value));
});
test("summary job responses accept only bounded safe metadata", () => {
  for (const value of [
    null,
    {},
    [{ id: "bad", status: "completed" }],
    [{ id: sample.conversationId, status: "unknown" }],
    [
      { id: sample.conversationId, status: "queued" },
      { id: sample.conversationId, status: "running" },
    ],
  ])
    assert.throws(() => summaryJobs(value));
});
