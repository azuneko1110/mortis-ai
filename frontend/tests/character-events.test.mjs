import test from "node:test";
import assert from "node:assert/strict";
import {
  summary,
  summaries,
  detail,
  resolution,
  operation,
  eventErrors,
} from "../app/features/character-events/model.ts";
import {
  apiRequest,
  ApiError,
  safeError,
} from "../app/lib/api/client.server.ts";
const id = "00000000-0000-0000-0000-000000000001";
const active = {
  eventId: "sample",
  title: "标题",
  definitionVersion: 1,
  epoch: 0,
  status: "IN_PROGRESS",
  available: false,
  completed: false,
  attemptId: id,
};
const result = {
  characterId: id,
  eventId: "sample",
  title: "标题",
  definitionVersion: 1,
  epoch: 0,
  attemptId: id,
  status: "COMPLETED",
  choiceId: "listen",
  outcomeId: "quiet",
  narration: "原始内容 <script>",
  familiarityChange: 2,
  trustChange: 1,
  relationship: {
    familiarity: 12,
    trust: 11,
    stage: "ACQUAINTANCE",
    version: 2,
    updatedAt: "2026-11-18T00:00:00Z",
  },
  completedAt: "2026-11-18T00:00:00Z",
};
test("event adapters allowlist metadata and literal text while hiding reward rules", () => {
  assert.deepEqual(
    summary({ ...active, rewards: { trust: 100 }, privatePrompt: "secret" }),
    active,
  );
  const scene = {
    event: active,
    introduction: "Literal *text*",
    choices: [{ id: "listen", text: "Listen" }],
    resolution: null,
  };
  assert.deepEqual(
    detail({
      ...scene,
      choices: [{ ...scene.choices[0], reward: 100, outcomeId: "secret" }],
    }),
    scene,
  );
  assert.deepEqual(resolution({ ...result, privatePrompt: "secret" }), result);
  assert.deepEqual(operation({ ...result, reward: 100 }), {
    eventId: "sample",
    definitionVersion: 1,
    epoch: 0,
    attemptId: id,
    choiceId: "listen",
  });
});
test("event adapters reject inconsistent lifecycles, identifiers, duplicate choices and reward bounds", () => {
  for (const v of [
    null,
    {},
    { ...active, attemptId: null },
    { ...active, available: true },
    { ...active, epoch: -1 },
    { ...active, eventId: "../escape" },
    { ...active, definitionVersion: 0 },
  ])
    assert.throws(() => summary(v));
  assert.throws(() => summaries([active, active]));
  for (const v of [
    { event: active, introduction: null, choices: [], resolution: null },
    {
      event: { ...active, status: "LOCKED", attemptId: null },
      introduction: "Hidden",
      choices: [],
      resolution: null,
    },
    {
      event: active,
      introduction: "Text",
      choices: [
        { id: "same", text: "One" },
        { id: "same", text: "Two" },
      ],
      resolution: null,
    },
    {
      event: { ...active, status: "COMPLETED", completed: true },
      introduction: null,
      choices: [],
      resolution: { ...result, epoch: 1 },
    },
  ])
    assert.throws(() => detail(v));
  for (const v of [
    { ...result, familiarityChange: 101 },
    { ...result, relationship: { ...result.relationship, stage: "UNKNOWN" } },
    { ...result, completedAt: "bad" },
  ])
    assert.throws(() => resolution(v));
});
test("historical receipt accepts original relationship version and deltas without recalculation", () => {
  const completed = { ...active, status: "COMPLETED", completed: true };
  assert.deepEqual(
    detail({
      event: completed,
      introduction: null,
      choices: [],
      resolution: result,
    }).resolution,
    result,
  );
});
test("every event ProblemDetail maps to a safe localized error without leaking backend detail", async () => {
  const original = globalThis.fetch;
  try {
    for (const [code, kind] of Object.entries(eventErrors)) {
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ code, detail: "private prompt" }), {
          status: code === "event_not_found" ? 404 : 409,
          headers: { "Content-Type": "application/problem+json" },
        });
      await assert.rejects(
        apiRequest("/api/v1/characters/x/events", (v) => v),
        (error) => {
          assert.ok(error instanceof ApiError);
          assert.equal(error.kind, kind);
          assert.equal(safeError(error).kind, kind);
          assert.ok(!error.message.includes("private"));
          return true;
        },
      );
    }
  } finally {
    globalThis.fetch = original;
  }
});

test("structured scenes retain ordered literal blocks and choose one complete authored locale", async () => {
  const { content, localized } =
    await import("../app/features/character-events/model.ts");
  const authored = {
    defaultLanguage: "zh-CN",
    locales: {
      "zh-CN": {
        title: "练习",
        blocks: [
          { type: "narration", text: "一行\n\n另一行" },
          {
            type: "dialogue",
            speaker: "character",
            text: "<img src=x onerror=alert(1)>",
          },
        ],
        choices: { listen: "听" },
      },
      en: {
        title: "Practice",
        blocks: [
          { type: "narration", text: "A pause." },
          { type: "dialogue", speaker: "character", text: "Try again?" },
        ],
        choices: { listen: "Listen" },
      },
    },
  };
  assert.deepEqual(content(authored), authored);
  assert.equal(localized(authored, "en-US").title, "Practice");
  assert.equal(localized(authored, "zh-CN").choices.listen, "听");
  assert.equal(localized(authored, "fr").language, "zh-CN");
  assert.deepEqual(
    detail({
      event: active,
      introduction: "Legacy fallback",
      content: authored,
      choices: [{ id: "listen", text: "听" }],
      resolution: null,
    }).content,
    authored,
  );
  assert.throws(() =>
    detail({
      event: { ...active, status: "LOCKED", attemptId: null },
      introduction: null,
      content: authored,
      choices: [],
      resolution: null,
    }),
  );
});
test("structured content rejects unsupported types speakers languages incomplete choices and excess text", async () => {
  const { content } = await import("../app/features/character-events/model.ts");
  const bundle = (blocks, choices = { listen: "Listen" }) => ({
    defaultLanguage: "en",
    locales: { en: { title: "Title", blocks, choices } },
  });
  for (const block of [
    { type: "html", text: "<b>bad</b>" },
    { type: "dialogue", text: "missing speaker" },
    { type: "dialogue", speaker: "user", text: "wrong speaker" },
    { type: "narration", speaker: "character", text: "bad" },
    { type: "dialogue", speaker: "character", text: "text", html: "<script>" },
    { type: "narration", text: "a\0b" },
    { type: "narration", text: "x".repeat(4001) },
    { type: "narration", text: " " },
  ])
    assert.throws(() => content(bundle([block])));
  assert.throws(() => content(bundle([])));
  assert.throws(() =>
    content(bundle(Array(33).fill({ type: "narration", text: "x" }))),
  );
  assert.throws(() =>
    content({
      ...bundle([{ type: "narration", text: "x" }]),
      defaultLanguage: "zh-CN",
    }),
  );
  assert.throws(() =>
    detail({
      event: active,
      introduction: "fallback",
      choices: [{ id: "listen", text: "Listen" }],
      content: bundle([{ type: "narration", text: "x" }], {}),
      resolution: null,
    }),
  );
  assert.throws(() =>
    resolution({
      ...result,
      content: bundle([{ type: "narration", text: "x" }]),
    }),
  );
  const outcome = bundle(
    [{ type: "dialogue", speaker: "character", text: "Thank you." }],
    {},
  );
  assert.deepEqual(
    resolution({ ...result, content: outcome }).content,
    outcome,
  );
});
