import assert from "node:assert/strict";
import test from "node:test";
import {
  publicCards,
  publicCharacter,
  publicPortraitUrl,
} from "../app/features/public-characters/model.ts";

const id = "12345678-1234-1234-1234-123456789012";
const at = "2026-12-01T00:00:00Z";
const shared = {
  id,
  name: "Luna",
  description: "",
  avatar: "moon",
  author: "Operator",
  mine: false,
  publishedAt: at,
};
const detail = {
  ...shared,
  personality: "Kind",
  systemPrompt: "Brief",
  exampleDialogues: [],
  initiative: "LOW",
  expressionStyle: "DIALOGUE",
  responseLength: "SHORT",
  internalMonologueEnabled: false,
  portraits: [{ id, expression: "DEFAULT" }],
  lore: [{ id, name: "Garden", content: "Quiet", keywords: ["moon"] }],
};

test("list pages keep only known fields and decode their own output", () => {
  const page = publicCards({
    items: [{ ...shared, portraitId: null, ownerId: id, email: "a@b.test" }],
    nextCursor: "next",
  });
  assert.deepEqual(page.items, [
    { ...shared, createdAt: at, portraitId: null },
  ]);
  // The resource route sends decoded pages, which the browser decodes again.
  assert.deepEqual(publicCards(JSON.parse(JSON.stringify(page))), page);
  for (const bad of [
    { ...shared, portraitId: "x" },
    { ...shared, portraitId: null, author: " " },
    { ...shared, portraitId: null, publishedAt: "soon" },
  ])
    assert.throws(() => publicCards({ items: [bad], nextCursor: null }));
  assert.throws(() => publicCards({ items: [], nextCursor: "" }));
});

test("details drop private fields and reject malformed parts", () => {
  const value = publicCharacter({ ...detail, email: "a@b.test", ownerId: id });
  assert.equal(value.character.systemPrompt, "Brief");
  assert.equal(value.lore[0].name, "Garden");
  assert.equal(JSON.stringify(value).includes("a@b.test"), false);
  assert.equal("ownerId" in value.character, false);
  assert.throws(() =>
    publicCharacter({ ...detail, portraits: [{ id, expression: "ANGRY" }] }),
  );
  assert.throws(() => publicCharacter({ ...detail, lore: [{ id }] }));
  assert.equal(
    publicPortraitUrl(id, detail.portraits[0], true),
    `/resources/public-portraits/${id}/DEFAULT?v=${id}&variant=avatar`,
  );
});
