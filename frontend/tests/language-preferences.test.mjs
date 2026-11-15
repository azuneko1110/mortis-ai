import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveLanguage,
  matchBrowserLanguage,
  initialLanguage,
  acceptedLanguages,
  cookiePreference,
  preferenceCookie,
  savedPreference,
} from "../app/i18n/preferences.ts";
for (const [input, expected] of [
  ["en-CA", "en"],
  ["en-US", "en"],
  ["zh-CN", "zh-CN"],
  ["zh-SG", "zh-CN"],
  ["zh-TW", "zh-CN"],
  ["zh-Hant-HK", "zh-CN"],
  ["ja-JP", "en"],
])
  test(`AUTO resolves ${input}`, () =>
    assert.equal(resolveLanguage("AUTO", [input]), expected));
test("browser ordering chooses the first supported language and falls back to navigator.language", () => {
  assert.equal(resolveLanguage("AUTO", ["ja", "zh-SG", "en-US"]), "zh-CN");
  assert.equal(resolveLanguage("AUTO", ["en-CA", "zh-CN"]), "en");
  assert.equal(resolveLanguage("AUTO", [], "zh-HK"), "zh-CN");
  assert.equal(matchBrowserLanguage("fr"), undefined);
});
test("manual choices override detected languages and legacy choices migrate explicitly", () => {
  assert.equal(resolveLanguage("ENGLISH", ["zh-CN"]), "en");
  assert.equal(resolveLanguage("SIMPLIFIED_CHINESE", ["en-US"]), "zh-CN");
  assert.equal(savedPreference("en"), "ENGLISH");
  assert.equal(savedPreference("zh-CN"), "SIMPLIFIED_CHINESE");
  assert.equal(savedPreference("invalid"), undefined);
});
test("Accept-Language respects quality, order and exclusions", () => {
  assert.deepEqual(
    acceptedLanguages("ja;q=1,zh-SG;q=.8,en-US;q=.7,zh-TW;q=0,fr;q=bad"),
    ["ja", "zh-SG", "en-US"],
  );
  assert.equal(
    initialLanguage(null, "ja,zh-TW;q=.8,en;q=.5").language,
    "zh-CN",
  );
  assert.equal(initialLanguage(null, null).preference, "AUTO");
});
test("cookie is authoritative, bounded to supported preferences and uses persistent site scope", () => {
  const cookie = preferenceCookie("ENGLISH", true);
  assert.equal(cookiePreference(cookie), "ENGLISH");
  assert.match(cookie, /Max-Age=31536000/);
  assert.match(cookie, /Path=\//);
  assert.match(cookie, /SameSite=Lax; Secure/);
  assert.equal(cookiePreference("mortis-ai.ui-language=%invalid"), undefined);
  assert.equal(
    initialLanguage("mortis-ai.ui-language=ENGLISH", "zh-CN").language,
    "en",
  );
  assert.equal(
    initialLanguage("mortis-ai.ui-language=AUTO", "zh-CN").language,
    "zh-CN",
  );
  assert.equal(
    initialLanguage("mortis-ai.ui-language=other", "en").hasPreference,
    false,
  );
});
