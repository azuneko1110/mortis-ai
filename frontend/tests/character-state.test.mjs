import test from "node:test";
import assert from "node:assert/strict";
import {
  stateView,
  evaluations,
  confessionOption,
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
  },
  romance: {
    enabled: false,
    disposition: "SLOW",
    style: "AUTO",
    affection: 0,
    status: "NONE",
    confessionAvailableAt: null,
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
    { ...sample, romance: undefined },
    { ...sample, romance: { ...sample.romance, affection: 101 } },
    { ...sample, romance: { ...sample.romance, disposition: "ALWAYS" } },
    { ...sample, romance: { ...sample.romance, style: "YANDERE" } },
    { ...sample, romance: { ...sample.romance, style: undefined } },
    { ...sample, romance: { ...sample.romance, status: "MARRIED" } },
    { ...sample, romance: { ...sample.romance, enabled: "true" } },
    // Disabled romance can never carry a status.
    { ...sample, romance: { ...sample.romance, status: "INTERESTED" } },
  ])
    assert.throws(() => stateView(value));
});

test("enabled romance keeps its disposition affection and status", () => {
  const value = {
    ...sample,
    romance: {
      enabled: true,
      disposition: "OPEN",
      style: "AUTO",
      affection: 45,
      status: "INTERESTED",
      confessionAvailableAt: "2026-12-07T00:00:00Z",
    },
  };
  assert.deepEqual(stateView(value), value);
  assert.throws(() =>
    stateView({
      ...value,
      romance: { ...value.romance, confessionAvailableAt: "soon" },
    }),
  );
});

test("the chat offers a confession only with romance on and not dating", () => {
  const romance = (patch) => ({
    ...sample,
    romance: { ...sample.romance, ...patch },
  });
  assert.equal(confessionOption(null), "hidden");
  assert.equal(confessionOption(sample), "hidden");
  assert.equal(
    confessionOption(romance({ enabled: true, status: "INTERESTED" })),
    "ready",
  );
  assert.equal(
    confessionOption(
      romance({ enabled: true, confessionAvailableAt: "2026-12-07T00:00:00Z" }),
    ),
    "cooldown",
  );
  assert.equal(
    confessionOption(romance({ enabled: true, status: "DATING" })),
    "hidden",
  );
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
test("LLM-assisted mode keeps reading until an evaluation changes the mood", async () => {
  const llm = {
    ...sample,
    settings: { ...sample.settings, mode: "LLM_ASSISTED" },
  };
  const moved = {
    ...llm,
    emotion: {
      ...llm.emotion,
      mood: "HAPPY",
      intensity: 30,
      version: llm.emotion.version + 1,
    },
  };
  const values = [llm, llm, llm, moved, moved];
  const waits = [];
  let reads = 0;
  await refreshCompletedTurn({
    characterId: sample.characterId,
    signal: new AbortController().signal,
    read: async () => values[reads++],
    publish: () => {},
    wait: async (ms) => {
      waits.push(ms);
    },
  });
  assert.equal(reads, 4);
  assert.deepEqual(waits, [1500, 2500, 4000]);
  reads = 0;
  waits.length = 0;
  await refreshCompletedTurn({
    characterId: sample.characterId,
    signal: new AbortController().signal,
    read: async () => (reads++, llm),
    publish: () => {},
    wait: async (ms) => {
      waits.push(ms);
    },
  });
  assert.equal(reads, 6);
  assert.deepEqual(waits, [1500, 2500, 4000, 6000, 8000]);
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

test("a server-confirmed idle turn stops polling even in assisted mode", async () => {
  for (const flags of [[false], [true, false], [true, true, false]]) {
    let reads = 0;
    await refreshCompletedTurn({
      characterId: sample.characterId,
      signal: new AbortController().signal,
      read: async () => ({
        ...sample,
        settings: { ...sample.settings, mode: "LLM_ASSISTED" },
        pending: flags[reads++],
      }),
      publish: () => {},
      wait: async () => {},
    });
    assert.equal(reads, flags.length);
  }
});
