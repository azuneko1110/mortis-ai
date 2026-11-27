import { test } from "node:test";
import assert from "node:assert/strict";
import { consumeSse } from "../app/features/chat/streaming/sse.ts";
import {
  generate as requestGeneration,
  GenerationError,
} from "../app/features/chat/streaming/generation.ts";
const generate = (...args) => requestGeneration(...args, "fixture-token");
const encoder = new TextEncoder();
function stream(text, size = 1) {
  const bytes = encoder.encode(text);
  return new ReadableStream({
    start(c) {
      for (let i = 0; i < bytes.length; i += size)
        c.enqueue(bytes.slice(i, i + size));
      c.close();
    },
  });
}
const conversationId = "12345678-1234-1234-1234-123456789012",
  requestId = "12345678-1234-1234-1234-123456789013";
const message = (role, id) => ({
  id,
  conversationId,
  role,
  content: "你好",
  createdAt: "2026-11-14T00:00:00Z",
});
const frame = (event, data) =>
  `event: ${event}\ndata: ${JSON.stringify({ conversationId, requestId, ...data })}\n\n`;
async function withStream(text, callback) {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(stream(text), {
      headers: { "Content-Type": "text/event-stream" },
    });
  try {
    await callback();
  } finally {
    globalThis.fetch = original;
  }
}

test("SSE parses split UTF-8, CRLF, comments and multiline data at every byte boundary", async () => {
  for (const size of [1, 2, 3, 7, 19, 1000]) {
    const events = [];
    await consumeSse(
      stream(
        ": hi\r\nevent: delta\r\ndata: 你好 🌙\r\ndata: next\r\n\r\n",
        size,
      ),
      (e) => events.push(e),
    );
    assert.deepEqual(events, [{ event: "delta", data: "你好 🌙\nnext" }]);
  }
});
test("SSE ignores incomplete final frames and bounds a malformed frame", async () => {
  const events = [];
  await consumeSse(stream("event: delta\ndata: unfinished", 100), (e) =>
    events.push(e),
  );
  assert.deepEqual(events, []);
  await assert.rejects(
    consumeSse(stream("data: " + "x".repeat(256001), 10000), () => {}),
    /too large/,
  );
});
test("SSE cancellation cancels the reader and does not dispatch late events", async () => {
  let cancelled = false;
  const controller = new AbortController();
  const pending = consumeSse(
    new ReadableStream({
      cancel() {
        cancelled = true;
      },
    }),
    () => assert.fail("late event"),
    controller.signal,
  );
  controller.abort();
  await assert.rejects(pending, (error) => error.name === "AbortError");
  assert.equal(cancelled, true);
});
test("generation events validate IDs and roles and reconcile a completed assistant", async () => {
  const text =
    frame("started", { userMessage: message("USER", requestId) }) +
    frame("delta", { text: "你好 🌙" }) +
    frame("completed", {
      assistantMessage: message("ASSISTANT", conversationId),
    });
  await withStream(text, async () => {
    const events = [];
    await generate(
      conversationId,
      requestId,
      "Hi",
      new AbortController().signal,
      (e) => events.push(e),
    );
    assert.deepEqual(
      events.map((e) => e.event),
      ["started", "delta", "completed"],
    );
    assert.equal(events[0].user.role, "user");
    assert.equal(events[2].assistant.role, "assistant");
  });
});
test("interrupted generation cannot be treated as persisted completion", async () =>
  withStream(
    frame("started", { userMessage: message("USER", requestId) }) +
      frame("delta", { text: "partial" }),
    async () =>
      assert.rejects(
        generate(
          conversationId,
          requestId,
          "Hi",
          new AbortController().signal,
          () => {},
        ),
        (e) => e instanceof GenerationError && e.kind === "interrupted",
      ),
  ));
test("cross-conversation or invalid-role frames are rejected", async () => {
  for (const text of [
    frame("started", { userMessage: message("ASSISTANT", requestId) }),
    frame("started", {
      userMessage: { ...message("USER", requestId), conversationId: requestId },
    }),
  ])
    await withStream(text, async () =>
      assert.rejects(
        generate(
          conversationId,
          requestId,
          "Hi",
          new AbortController().signal,
          () => {},
        ),
      ),
    );
});
test("provider error frames expose a safe code instead of raw exception text", async () =>
  withStream(
    frame("error", { code: "authentication", message: "private details" }),
    async () => {
      const events = [];
      await generate(
        conversationId,
        requestId,
        "Hi",
        new AbortController().signal,
        (e) => events.push(e),
      );
      assert.deepEqual(events, [{ event: "error", code: "authentication" }]);
    },
  ));

test("OpenAI quota failure stays distinct from backend unavailable without leaking raw provider text", async () =>
  withStream(
    frame("error", {
      code: "quotaExceeded",
      message: "private provider details",
    }),
    async () => {
      const events = [];
      await generate(
        conversationId,
        requestId,
        "Hi",
        new AbortController().signal,
        (e) => events.push(e),
      );
      assert.deepEqual(events, [{ event: "error", code: "quotaExceeded" }]);
    },
  ));

test("canonical SSE validates the patch against its stream before applying it", async () => {
  const start = frame("started", {
    userMessage: message("USER", requestId),
    presentationMode: "character",
  });
  const span = ["narration", 0, 3];
  const decoded = [{ type: "narration", start: 0, end: 3 }];
  const patch = { from: 0, stable: 1, segments: [span] };
  const body = frame("delta", { text: "雨🌙", presentation: patch });
  const view = { mode: "character", segments: [span] };
  const done = frame("completed", {
    assistantMessage: {
      ...message("ASSISTANT", conversationId),
      content: "雨🌙",
      presentation: view,
    },
  });
  const events = [];
  await withStream(start + body + done, () =>
    generate(
      conversationId,
      requestId,
      "Hi",
      new AbortController().signal,
      (e) => events.push(e),
    ),
  );
  assert.deepEqual(events[1], {
    event: "delta",
    text: "雨🌙",
    patch: { ...patch, segments: decoded },
  });
  assert.deepEqual(events[2].assistant.presentation, {
    ...view,
    segments: decoded,
  });
  await withStream(
    frame("started", { userMessage: message("USER", requestId) }) + body,
    async () =>
      assert.rejects(
        generate(
          conversationId,
          requestId,
          "Hi",
          new AbortController().signal,
          () => {},
        ),
        (error) => error.kind === "unexpected",
      ),
  );
  for (const invalid of [
    frame("delta", {
      text: "x",
      requestId: conversationId,
      presentation: patch,
    }),
    frame("delta", { text: "x", presentation: patch }),
    frame("delta", { text: "x" }),
    frame("completed", {
      assistantMessage: message("ASSISTANT", conversationId),
    }),
  ])
    await withStream(start + body + invalid, async () => {
      const accepted = [];
      await assert.rejects(
        generate(
          conversationId,
          requestId,
          "Hi",
          new AbortController().signal,
          (e) => accepted.push(e),
        ),
        (e) => e.kind === "unexpected",
      );
      assert.equal(accepted.length, 2);
    });
});
