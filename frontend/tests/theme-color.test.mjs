import test from "node:test";
import assert from "node:assert/strict";
import {
  cookieTheme,
  themeCookie,
  themes,
} from "../app/features/theme/theme.ts";

test("theme color defaults to gray and reads only known saved values", () => {
  for (const cookie of [null, "other=1", "mortis-ai.theme=NEON"])
    assert.equal(cookieTheme(cookie), "GRAY");
  assert.equal(cookieTheme("a=1; mortis-ai.theme=VIOLET; b=2"), "VIOLET");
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
