import test from "node:test";
import assert from "node:assert/strict";
import {
  bubbleColors,
  bubbleCookie,
  bubbleStyle,
  cookieBubbles,
  cookieTheme,
  themeCookie,
  themes,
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

test("bubbles are light violet and light green until saved, each speaker on its own", () => {
  const initial = { character: "LIGHT_VIOLET", user: "LIGHT_GREEN" };
  for (const cookie of [
    null,
    "mortis-ai.theme=GREEN",
    "mortis-ai.user-bubble=NEON; mortis-ai.character-bubble=NEON",
  ])
    assert.deepEqual(cookieBubbles(cookie), initial);
  for (const speaker of ["character", "user"])
    for (const color of bubbleColors)
      assert.deepEqual(
        cookieBubbles(
          `mortis-ai.theme=GRAY; ${bubbleCookie(speaker, color).split(";")[0]}`,
        ),
        { ...initial, [speaker]: color },
      );
});

test("light bubbles carry charcoal text and dark ones white", () => {
  assert.deepEqual(bubbleStyle({ character: "AUTO", user: "AUTO" }), {});
  assert.deepEqual(bubbleStyle({ character: "LIGHT_BLUE", user: "GREEN" }), {
    "--character-bubble-choice": "var(--bubble-LIGHT_BLUE)",
    "--character-dialogue-choice": "var(--bubble-text-on-light)",
    "--user-bubble-choice": "var(--bubble-GREEN)",
    "--user-dialogue-choice": "var(--bubble-text-on-dark)",
  });
});
