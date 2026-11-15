import test from "node:test";
import assert from "node:assert/strict";
import {
  stateView,
  evaluations,
} from "../app/features/character-state/model.ts";
const sample = {
  characterId: "00000000-0000-0000-0000-000000000001",
  relationship: {
    familiarity: 0,
    trust: 0,
    stage: "STRANGER",
    updatedAt: "2026-11-14T00:00:00Z",
    version: 0,
  },
  emotion: {
    mood: "NEUTRAL",
    intensity: 0,
    updatedAt: "2026-11-14T00:00:00Z",
    version: 0,
  },
  settings: { mode: "MANUAL", version: 0 },
};
test("character state response preserves distinct relationship emotion and mode while dropping unknown metadata", () => {
  assert.deepEqual(stateView({ ...sample, privateField: "hidden" }), sample);
  assert.deepEqual(
    evaluations([{ id: sample.characterId, status: "stale", raw: "private" }]),
    [{ id: sample.characterId, status: "stale" }],
  );
});
test("character state adapters reject invalid enums bounds versions and neutral inconsistencies", () => {
  for (const value of [
    null,
    {},
    { ...sample, characterId: "bad" },
    { ...sample, relationship: { ...sample.relationship, familiarity: 101 } },
    { ...sample, relationship: { ...sample.relationship, trust: -1 } },
    { ...sample, relationship: { ...sample.relationship, stage: "ROMANTIC" } },
    { ...sample, emotion: { ...sample.emotion, mood: "DIAGNOSIS" } },
    { ...sample, emotion: { ...sample.emotion, intensity: 1 } },
    { ...sample, settings: { mode: "AUTO", version: 0 } },
    { ...sample, settings: { mode: "MANUAL", version: 0.5 } },
  ])
    assert.throws(() => stateView(value));
});
test("evaluation response only accepts bounded safe statuses and UUID references", () => {
  for (const value of [
    null,
    {},
    [{ id: "bad", status: "completed" }],
    [{ id: sample.characterId, status: "unknown" }],
    [
      { id: sample.characterId, status: "queued" },
      { id: sample.characterId, status: "running" },
    ],
  ])
    assert.throws(() => evaluations(value));
});
