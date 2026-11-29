import test from "node:test";
import assert from "node:assert/strict";
import {
  chatStyleCookie,
  cookieChatStyle,
} from "../app/features/chat/style/chatStyle.ts";
import {
  portraitUrl,
  stagePortraitSources,
} from "../app/features/portraits/model.ts";

test("chat style defaults to classic and reads only known saved values", () => {
  assert.equal(cookieChatStyle(null), "CLASSIC");
  assert.equal(cookieChatStyle("other=1"), "CLASSIC");
  assert.equal(cookieChatStyle("mortis-ai.chat-style=BOLD"), "CLASSIC");
  assert.equal(
    cookieChatStyle("a=1; mortis-ai.chat-style=VISUAL_NOVEL; b=2"),
    "VISUAL_NOVEL",
  );
});

test("chat style cookie round-trips and is secure on https", () => {
  const cookie = chatStyleCookie("VISUAL_NOVEL", true);
  assert.equal(cookieChatStyle(cookie.split(";")[0]), "VISUAL_NOVEL");
  assert.match(cookie, /Path=\/; Max-Age=31536000; SameSite=Lax; Secure$/);
  assert.doesNotMatch(chatStyleCookie("CLASSIC"), /Secure/);
});

const id = "12345678-1234-1234-1234-123456789012";
const image = (expression) => ({
  id: `00000000-0000-0000-0000-00000000000${expression.length % 10}`,
  characterId: id,
  expression,
  originalFilename: "p.png",
  contentType: "image/png",
  fileSize: 100,
  width: 4,
  height: 3,
  createdAt: "2026-11-15T00:00:00Z",
  updatedAt: "2026-11-15T00:00:00Z",
});

test("stage portrait follows the current mood when variants are on", () => {
  const view = {
    expressionVariantsEnabled: true,
    portraits: [image("DEFAULT"), image("SAD"), image("WORRIED")],
    selectedExpression: "SAD",
  };
  assert.deepEqual(stagePortraitSources(view, "WORRIED"), [
    portraitUrl(image("WORRIED")),
    portraitUrl(image("SAD")),
    portraitUrl(image("DEFAULT")),
  ]);
  // A mood without its own portrait falls back to the server's choice.
  assert.deepEqual(stagePortraitSources(view, "HAPPY"), [
    portraitUrl(image("SAD")),
    portraitUrl(image("DEFAULT")),
  ]);
});

test("stage portrait uses only the default when variants are off", () => {
  const view = {
    expressionVariantsEnabled: false,
    portraits: [image("DEFAULT"), image("WORRIED")],
    selectedExpression: "DEFAULT",
  };
  assert.deepEqual(stagePortraitSources(view, "WORRIED"), [
    portraitUrl(image("DEFAULT")),
  ]);
  assert.deepEqual(stagePortraitSources(null, "WORRIED"), []);
});
