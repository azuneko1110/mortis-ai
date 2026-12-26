import test from "node:test";
import assert from "node:assert/strict";
import {
  cookieTheme,
  cookieUserBubble,
  themeCookie,
  themes,
  userBubbleCookie,
  userBubbles,
} from "../app/features/theme/theme.ts";

test("theme color defaults to violet and reads only known saved values", () => {
  for (const cookie of [null, "other=1", "mortis-ai.theme=NEON"])
    assert.equal(cookieTheme(cookie), "VIOLET");
  assert.equal(cookieTheme("a=1; mortis-ai.theme=GRAY; b=2"), "GRAY");
});

test("theme color cookie round-trips and is secure on https", () => {
  for (const theme of themes)
    assert.equal(cookieTheme(themeCookie(theme).split(";")[0]), theme);
  assert.match(
    themeCookie("GREEN", true),
    /Path=\/; Max-Age=31536000; SameSite=Lax; Secure$/,
  );
  assert.doesNotMatch(themeCookie("GREEN"), /Secure/);
});

test("the reader's bubble color follows the theme until one is saved", () => {
  for (const cookie of [
    null,
    "mortis-ai.theme=GREEN",
    "mortis-ai.user-bubble=NEON",
  ])
    assert.equal(cookieUserBubble(cookie), "AUTO");
  for (const bubble of userBubbles)
    assert.equal(
      cookieUserBubble(
        `mortis-ai.theme=GRAY; ${userBubbleCookie(bubble).split(";")[0]}`,
      ),
      bubble,
    );
});
