import test from "node:test";
import assert from "node:assert/strict";
import {
  invitation,
  operation,
  localized,
} from "../app/features/character-events/model.ts";
const id = "00000000-0000-0000-0000-000000000001";
const offer = {
  id,
  characterId: id,
  eventId: "practice",
  definitionVersion: 3,
  epoch: 0,
  attemptId: id,
  status: "OFFERED",
  offeredAt: "2026-11-19T00:00:00Z",
  expiresAt: "2026-11-20T00:00:00Z",
  content: {
    defaultLanguage: "zh-CN",
    locales: {
      "zh-CN": {
        title: "一起练琴",
        blocks: [
          { type: "narration", text: "谱子放在一旁。" },
          { type: "dialogue", speaker: "character", text: "一起练习吗？" },
        ],
        choices: {},
      },
    },
  },
};
test("invitation adapter exposes typed authored content and only allowlisted server identity", () => {
  assert.equal(invitation(null), null);
  assert.deepEqual(
    invitation({
      ...offer,
      rewardRules: { trust: 100 },
      sourceText: "private",
    }),
    offer,
  );
  assert.equal(
    localized(invitation(offer).content, "en").blocks[1].text,
    "一起练习吗？",
  );
  for (const status of ["ACCEPTED", "DISMISSED", "EXPIRED"])
    assert.equal(invitation({ ...offer, status }).status, status);
});
test("invitation adapter rejects malformed scope lifecycle times and embedded gameplay choices", () => {
  for (const value of [
    undefined,
    {},
    { ...offer, id: "bad" },
    { ...offer, characterId: "bad" },
    { ...offer, status: "AVAILABLE" },
    { ...offer, attemptId: null },
    { ...offer, expiresAt: offer.offeredAt },
    { ...offer, epoch: -1 },
    {
      ...offer,
      content: {
        ...offer.content,
        locales: {
          "zh-CN": {
            ...offer.content.locales["zh-CN"],
            choices: { start: "Start" },
          },
        },
      },
    },
  ])
    assert.throws(() => invitation(value));
});
test("accept retry identity includes invitation ID but cannot also submit an event choice", () => {
  const op = {
    eventId: "practice",
    definitionVersion: 3,
    epoch: 0,
    attemptId: id,
    invitationId: id,
  };
  assert.deepEqual(operation({ ...op, rewards: 100 }), op);
  assert.throws(() => operation({ ...op, invitationId: "bad" }));
  assert.throws(() => operation({ ...op, choiceId: "keep-time" }));
});

test("invitation response errors preserve stale auth and server categories instead of claiming network failure", async () => {
  const { eventResponseError } =
    await import("../app/features/character-events/responseError.ts");
  for (const [status, kind] of [
    [409, "eventInvitationStale"],
    [401, "unauthenticated"],
    [403, "forbidden"],
    [403, "csrfInvalid"],
    [500, "unexpected"],
    [503, "unavailable"],
    [503, "network"],
    [503, "timeout"],
  ])
    assert.deepEqual(eventResponseError(status, { error: { kind } }), { kind });
  assert.deepEqual(eventResponseError(409, { error: { kind: "invented" } }), {
    kind: "unexpected",
  });
  assert.deepEqual(eventResponseError(401, null), { kind: "unauthenticated" });
  assert.deepEqual(eventResponseError(403, null), { kind: "forbidden" });
  assert.deepEqual(eventResponseError(503, null), { kind: "unavailable" });
  assert.deepEqual(eventResponseError(500, null), { kind: "unexpected" });
  assert.deepEqual(eventResponseError(200, null), { kind: "unexpected" });
  assert.equal(eventResponseError(200, { invitation: null }), null);
});
