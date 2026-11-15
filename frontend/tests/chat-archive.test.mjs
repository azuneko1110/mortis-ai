import { test } from "node:test";
import assert from "node:assert/strict";
import {
  searchPage,
  searchParams,
  jumpUrl,
  mergeHits,
  maxExportBytes,
  exportFilename,
} from "../app/features/chat-archive/model.ts";
import { exportBlob } from "../app/features/chat-archive/download.ts";
const id = "12345678-1234-1234-1234-123456789012";
const hit = {
  messageId: id,
  conversationId: id,
  conversationTitle: "Title",
  characterId: null,
  characterName: null,
  messageRole: "ASSISTANT",
  createdAt: "2026-01-01T00:00:00Z",
  previewText: "中文 日本語 <script>x</script>",
};
test("search parameters preserve literal Unicode and wildcard text and scope", () => {
  const params = searchParams("  中文%_日本語  ", "CURRENT_CONVERSATION", id);
  assert.equal(params.get("q"), "中文%_日本語");
  assert.equal(params.get("conversationId"), id);
  assert.equal(
    searchParams("hello", "ALL_CONVERSATIONS", id).has("conversationId"),
    false,
  );
  for (const q of ["", "  ", "x".repeat(201)])
    assert.throws(() => searchParams(q, "ALL_CONVERSATIONS", null));
  assert.throws(() => searchParams("x", "CURRENT_CONVERSATION", null));
});
test("bounded search pages keep previews plain text and remove unrelated fields", () => {
  assert.deepEqual(
    searchPage({ results: [{ ...hit, secret: "no" }], nextCursor: null }),
    { results: [hit], nextCursor: null },
  );
  for (const change of [
    { previewText: "字".repeat(221) },
    { messageId: "../bad" },
    { createdAt: "invalid" },
  ])
    assert.throws(() =>
      searchPage({ results: [{ ...hit, ...change }], nextCursor: null }),
    );
  assert.throws(() =>
    searchPage({ results: Array(51).fill(hit), nextCursor: null }),
  );
});
test("pagination merges stable message identifiers without duplicates", () =>
  assert.deepEqual(
    mergeHits([hit], [hit, { ...hit, messageId: "other" }]).map(
      (h) => h.messageId,
    ),
    [id, "other"],
  ));
test("jump links retain conversation and target identifiers across refresh", () => {
  assert.equal(jumpUrl(hit), `/?conversation=${id}&message=${id}`);
  assert.throws(() => jumpUrl({ ...hit, messageId: "<script>" }));
});
test("export filenames and format extensions are deterministic", () => {
  assert.equal(exportFilename(id, "json"), `mortis-conversation-${id}.json`);
  assert.equal(exportFilename(id, "markdown"), `mortis-conversation-${id}.md`);
});
function response(text, type = "application/json") {
  return new Response(text, {
    headers: {
      "Content-Type": type,
      "Content-Length": String(new TextEncoder().encode(text).length),
    },
  });
}
test("download preserves UTF-8 and raw expression text", async () => {
  const text = '{"content":"中文 日本語 <action>波</action>"}';
  assert.equal(await (await exportBlob(response(text), "json")).text(), text);
  assert.equal(
    await (
      await exportBlob(response("# 标题\n", "text/markdown"), "markdown")
    ).text(),
    "# 标题\n",
  );
});
test("failed, oversized, mismatched and incomplete downloads never become files", async () => {
  for (const r of [
    new Response("error", { status: 503 }),
    response("<html>", "text/html"),
    new Response("a", {
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(maxExportBytes + 1),
      },
    }),
    new Response("a", {
      headers: { "Content-Type": "application/json", "Content-Length": "2" },
    }),
  ])
    await assert.rejects(exportBlob(r, "json"));
});

test("compressed HTTP downloads use the explicit decoded byte count", async () => {
  const text = "中文 日本語";
  const r = new Response(text, {
    headers: {
      "Content-Type": "application/json",
      "X-Export-Bytes": String(new TextEncoder().encode(text).length),
    },
  });
  assert.equal(await (await exportBlob(r, "json")).text(), text);
});
