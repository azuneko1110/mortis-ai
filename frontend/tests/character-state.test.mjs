import test from "node:test";
import assert from "node:assert/strict";
import {
  stateView,
  evaluations,
} from "../app/features/character-state/model.ts";
import { refreshCompletedTurn } from "../app/features/character-state/progressionRefresh.ts";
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
  settings: {
    mode: "MANUAL",
    version: 0,
    basicProgressionEnabled: false,
    basicProgressionEffective: false,
    naturalEventInvitationsEnabled: false,
  },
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

test("saved progression consent and OFF veto must agree with authoritative effective status", () => {
  for (const mode of ["MANUAL", "OFF", "LLM_ASSISTED"]) {
    const value = {
      ...sample,
      settings: {
        ...sample.settings,
        mode,
        basicProgressionEnabled: true,
        basicProgressionEffective: mode !== "OFF",
      },
    };
    assert.deepEqual(stateView(value), value);
    assert.throws(() =>
      stateView({
        ...value,
        settings: {
          ...value.settings,
          basicProgressionEffective: !value.settings.basicProgressionEffective,
        },
      }),
    );
  }
  for (const invalid of [null, "true", 1, undefined])
    assert.throws(() =>
      stateView({
        ...sample,
        settings: { ...sample.settings, basicProgressionEnabled: invalid },
      }),
    );
});
const enabled = {
  ...sample,
  settings: {
    ...sample.settings,
    basicProgressionEnabled: true,
    basicProgressionEffective: true,
  },
};
test("completed-turn reconciliation is bounded, publishes only reads and waits for the worker", async () => {
  const values = [
    enabled,
    {
      ...enabled,
      relationship: { ...enabled.relationship, familiarity: 1, version: 1 },
    },
    enabled,
  ];
  const published = [],
    waits = [];
  let reads = 0;
  await refreshCompletedTurn({
    characterId: sample.characterId,
    signal: new AbortController().signal,
    read: async () => values[reads++],
    publish: (value) => published.push(value),
    wait: async (ms) => {
      waits.push(ms);
    },
  });
  assert.equal(reads, 3);
  assert.deepEqual(waits, [1500, 2500]);
  assert.deepEqual(published, values);
});
test("disabled or OFF-paused settings stop after one read", async () => {
  for (const value of [
    sample,
    {
      ...enabled,
      settings: {
        ...enabled.settings,
        mode: "OFF",
        basicProgressionEffective: false,
      },
    },
  ]) {
    let reads = 0;
    await refreshCompletedTurn({
      characterId: sample.characterId,
      signal: new AbortController().signal,
      read: async () => {
        reads++;
        return value;
      },
      publish: () => {},
      wait: async () => {
        assert.fail("no polling when ineffective");
      },
    });
    assert.equal(reads, 1);
  }
});
test("aborts, foreign character reads and failed reads never publish fabricated progress", async () => {
  for (const kind of ["abort", "foreign", "failure"]) {
    const scope = new AbortController();
    let reads = 0;
    const run = refreshCompletedTurn({
      characterId: sample.characterId,
      signal: scope.signal,
      read: async () => {
        reads++;
        if (kind === "failure") throw Error("unavailable");
        if (kind === "abort") scope.abort();
        return {
          ...enabled,
          characterId: "00000000-0000-0000-0000-000000000002",
        };
      },
      publish: () => assert.fail("must not publish"),
      wait: async () => {},
    });
    if (kind === "failure") await assert.rejects(run);
    else await run;
    assert.equal(reads, 1);
  }
});
test("independent invitation consent keeps bounded completion checks even while scoring is OFF", async () => {
  let reads = 0;
  const waits = [];
  const value = {
    ...sample,
    settings: {
      ...sample.settings,
      mode: "OFF",
      naturalEventInvitationsEnabled: true,
    },
  };
  await refreshCompletedTurn({
    characterId: sample.characterId,
    signal: new AbortController().signal,
    read: async () => {
      reads++;
      return value;
    },
    publish: () => {},
    wait: async (ms) => waits.push(ms),
  });
  assert.equal(reads, 3);
  assert.deepEqual(waits, [1500, 2500]);
  assert.equal(stateView(value).settings.naturalEventInvitationsEnabled, true);
  for (const invalid of [undefined, null, "true", 1])
    assert.throws(() =>
      stateView({
        ...value,
        settings: {
          ...value.settings,
          naturalEventInvitationsEnabled: invalid,
        },
      }),
    );
});
