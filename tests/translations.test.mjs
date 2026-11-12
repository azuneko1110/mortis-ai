import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, copyFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compareTranslations } from "../scripts/check-translations.mjs";

test("translation CLI reports mismatches and exits unsuccessfully", async () => {
  const root = await mkdtemp(join(tmpdir(), "mortis-i18n-"));
  try {
    await mkdir(join(root, "scripts"));
    await mkdir(join(root, "app/i18n/locales"), { recursive: true });
    await copyFile(
      new URL("../scripts/check-translations.mjs", import.meta.url),
      join(root, "scripts/check-translations.mjs"),
    );
    await writeFile(
      join(root, "app/i18n/locales/en.json"),
      JSON.stringify({ chat: { send: "Send" } }),
    );
    await writeFile(
      join(root, "app/i18n/locales/zh-CN.json"),
      JSON.stringify({ chat: { stop: "停止" } }),
    );
    const result = spawnSync(
      process.execPath,
      [join(root, "scripts/check-translations.mjs")],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Missing in zh-CN: chat\.send/);
    assert.match(result.stderr, /Extra in zh-CN: chat\.stop/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("translation values may differ while nested keys match", () => {
  assert.deepEqual(
    compareTranslations({ chat: { send: "Send" } }, { chat: { send: "发送" } }),
    [],
  );
});

test("translation validation reports exact missing and extra paths", () => {
  assert.deepEqual(
    compareTranslations({ chat: { send: "Send" } }, { chat: { stop: "停止" } }),
    ["Extra in zh-CN: chat.stop", "Missing in zh-CN: chat.send"],
  );
});

test("translation validation detects structural mismatches and empty objects", () => {
  const errors = compareTranslations(
    { chat: { send: "Send" }, empty: {} },
    { chat: "聊天" },
  );
  assert(errors.includes("Missing in zh-CN: chat.send"));
  assert(errors.includes("Missing in zh-CN: empty"));
  assert(errors.includes("Type mismatch at chat: en=object, zh-CN=string"));
});

test("translation validation supports nested arrays", () => {
  assert.deepEqual(
    compareTranslations({ hints: ["Send", "Stop"] }, { hints: ["发送"] }),
    ["Missing in zh-CN: hints.1"],
  );
});
