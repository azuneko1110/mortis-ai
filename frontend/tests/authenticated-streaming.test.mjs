import { test } from "node:test";
import assert from "node:assert/strict";
import { generationAction } from "../app/lib/api/generation.server.ts";
import {
  generate,
  cancelGeneration,
  GenerationError,
} from "../app/features/chat/streaming/generation.ts";
import { createSessionLifecycle } from "../app/lib/auth/session-lifecycle.ts";
const id = "12345678-1234-1234-1234-123456789012",
  key = "12345678-1234-1234-1234-123456789013";
const user = {
  id,
  email: "fixture@example.test",
  displayName: "Fixture",
  role: "MEMBER",
  status: "ACTIVE",
};
const encoder = new TextEncoder();
const frame = (event, value) =>
  `event: ${event}\ndata: ${JSON.stringify({ conversationId: id, requestId: key, ...value })}\n\n`;
const message = {
  id: key,
  conversationId: id,
  role: "USER",
  content: "Fixture",
  createdAt: "2026-11-14T00:00:00Z",
};
const sse = (text, headers = {}) =>
  new Response(text, {
    headers: { "Content-Type": "text/event-stream", ...headers },
  });
const incoming = ({
  method = "POST",
  session = "alice",
  token = "caller-token",
  signal,
} = {}) =>
  new Request("https://mortis.example/resources/generate", {
    method,
    signal,
    headers: {
      Cookie: `other=private; MORTIS_SESSION=${session}`,
      "Content-Type": "application/json",
      ...(token ? { "X-CSRF-TOKEN": token } : {}),
    },
    body: JSON.stringify({
      conversationId: id,
      requestId: key,
      content: "Fixture",
    }),
  });
async function mock(fetch, run) {
  const original = globalThis.fetch;
  globalThis.fetch = fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}
const run = (signal, receive = () => {}) =>
  generate(id, key, "Fixture", signal, receive, "caller-token");

test("generation authenticates before SSE, allowlists session/CSRF, and preserves separate cookies", async () => {
  const calls = [];
  await mock(
    async (url, options) => {
      calls.push(url.pathname);
      assert.equal(options.headers.Cookie, "MORTIS_SESSION=alice");
      if (url.pathname === "/api/auth/me") return Response.json(user);
      assert.equal(options.headers.Accept, "text/event-stream");
      assert.equal(options.headers["X-CSRF-TOKEN"], "caller-token");
      assert.deepEqual(JSON.parse(options.body), {
        requestId: key,
        content: "Fixture",
      });
      const headers = new Headers({
        "Content-Type": "text/event-stream; charset=utf-8",
        "Content-Language": "zh-CN",
      });
      headers.append(
        "Set-Cookie",
        "MORTIS_SESSION=rotated; Path=/; HttpOnly; Secure; SameSite=Lax",
      );
      headers.append(
        "Set-Cookie",
        "fixture=1; Expires=Wed, 01 Jan 2031 00:00:00 GMT; Path=/",
      );
      return new Response(frame("error", { code: "cancelled" }), { headers });
    },
    async () => {
      const response = await generationAction(incoming());
      assert.equal(response.status, 200);
      assert.match(response.headers.get("Content-Type"), /text\/event-stream/);
      assert.match(response.headers.get("Cache-Control"), /private.*no-store/);
      assert.equal(response.headers.get("Content-Language"), "zh-CN");
      assert.equal(response.headers.getSetCookie().length, 2);
      assert.match(await response.text(), /event: error/);
      assert.equal(calls.length, 2);
    },
  );
});
for (const [status, code, expected] of [
  [401, "unauthenticated", "unauthenticated"],
  [403, "csrf_invalid", "csrfInvalid"],
  [403, "forbidden", "forbidden"],
  [404, "not_found", "notFound"],
  [429, "limited", "rateLimited"],
  [503, "generation_configuration", "configuration"],
  [401, "generation_authentication", "authentication"],
]) {
  test(`pre-stream ${code} keeps status/cookies and never commits SSE`, async () => {
    await mock(
      async (url) =>
        url.pathname === "/api/auth/me"
          ? Response.json(user)
          : Response.json(
              { code, detail: "private" },
              {
                status,
                headers: {
                  "Set-Cookie": "MORTIS_SESSION=; Max-Age=0; Path=/",
                  "Retry-After": "60",
                },
              },
            ),
      async () => {
        const result = await generationAction(incoming());
        assert.equal(result.init.status, status);
        assert.deepEqual(result.data, { code: expected });
        assert.equal(
          result.init.headers.has("X-Mortis-Auth"),
          expected === "unauthenticated",
        );
        assert.equal(result.init.headers.getSetCookie().length, 1);
        if (status === 429)
          assert.equal(result.init.headers.get("Retry-After"), "60");
      },
    );
  });
}
test("anonymous and missing-CSRF requests cannot reach a provider", async () => {
  for (const anonymous of [true, false]) {
    let calls = 0;
    await mock(
      async (url) => {
        calls++;
        assert.equal(url.pathname, "/api/auth/me");
        return Response.json(anonymous ? { code: "unauthenticated" } : user, {
          status: anonymous ? 401 : 200,
        });
      },
      async () => {
        const result = await generationAction(incoming({ token: null }));
        assert.equal(result.init.status, anonymous ? 401 : 403);
        assert.equal(calls, 1);
      },
    );
  }
});
test("raw SSE is incremental and browser cancellation propagates abort without DELETE", async () => {
  let source,
    backendSignal,
    cancelled = false;
  const methods = [];
  await mock(
    async (url, options) => {
      methods.push(options.method);
      if (url.pathname === "/api/auth/me") return Response.json(user);
      backendSignal = options.signal;
      return new Response(
        new ReadableStream({
          start(controller) {
            source = controller;
            controller.enqueue(encoder.encode("first\n"));
          },
          cancel() {
            cancelled = true;
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
    async () => {
      const response = await generationAction(incoming());
      const reader = response.body.getReader();
      assert.equal(
        new TextDecoder().decode((await reader.read()).value),
        "first\n",
      );
      source.enqueue(encoder.encode("second\n"));
      assert.equal(
        new TextDecoder().decode((await reader.read()).value),
        "second\n",
      );
      await reader.cancel();
      assert.equal(backendSignal.aborted, true);
      assert.equal(cancelled, true);
      assert.deepEqual(methods, ["GET", "POST"]);
    },
  );
});
test("incoming disconnect aborts the backend reader without late cancellation requests", async () => {
  const controller = new AbortController();
  let backendSignal;
  let cancelled = false;
  const paths = [];
  await mock(
    async (url, options) => {
      paths.push(url.pathname);
      if (url.pathname === "/api/auth/me") return Response.json(user);
      backendSignal = options.signal;
      return new Response(
        new ReadableStream({
          cancel() {
            cancelled = true;
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
    async () => {
      const response = await generationAction(
        incoming({ signal: controller.signal }),
      );
      controller.abort();
      await response.body.cancel();
      assert.equal(backendSignal.aborted, true);
      assert.equal(cancelled, true);
      assert.equal(paths.length, 2);
    },
  );
});
for (const status of [204, 200, 401, 403, 503]) {
  test(`Stop backend ${status} is acknowledged only for 204`, async () => {
    await mock(
      async (url, options) => {
        if (url.pathname === "/api/auth/me") return Response.json(user);
        assert.equal(
          url.pathname,
          `/api/v1/conversations/${id}/generations/${key}`,
        );
        assert.equal(options.method, "DELETE");
        assert.equal(options.headers["X-CSRF-TOKEN"], "caller-token");
        return status === 204
          ? new Response(null, { status })
          : Response.json({ code: "forbidden" }, { status });
      },
      async () => {
        const result = await generationAction(incoming({ method: "DELETE" }));
        if (status === 204) assert.equal(result.status, 204);
        else assert.equal(result.init.status, status === 200 ? 502 : status);
      },
    );
  });
}
test("concurrent generation scopes do not share cookies or rotation headers", async () => {
  await mock(
    async (url, options) => {
      if (url.pathname === "/api/auth/me") return Response.json(user);
      const session = options.headers.Cookie.split("=")[1];
      return sse(session, {
        "Set-Cookie": `MORTIS_SESSION=${session}-rotated; Path=/`,
      });
    },
    async () => {
      const responses = await Promise.all(
        ["alice", "bob"].map((session) =>
          generationAction(incoming({ session })),
        ),
      );
      for (const [index, name] of ["alice", "bob"].entries()) {
        assert.equal(await responses[index].text(), name);
        assert.deepEqual(responses[index].headers.getSetCookie(), [
          `MORTIS_SESSION=${name}-rotated; Path=/`,
        ]);
      }
    },
  );
});
for (const [body, expired, code] of [
  [frame("error", { code: "cancelled" }), true, "unauthenticated"],
  [frame("started", { userMessage: message }), true, "unauthenticated"],
  [frame("started", { userMessage: message }), false, "interrupted"],
]) {
  test(`ambiguous stream termination confirms session=${expired} without replaying generation`, async () => {
    const calls = [];
    await mock(
      async (path) => {
        calls.push(path);
        return path === "/auth/me"
          ? Response.json({}, { status: expired ? 401 : 200 })
          : sse(body);
      },
      async () => {
        await assert.rejects(
          run(new AbortController().signal),
          (error) => error instanceof GenerationError && error.kind === code,
        );
        assert.deepEqual(calls, ["/resources/generate", "/auth/me"]);
      },
    );
  });
}
test("provider credentials remain distinct from session expiry and do not trigger probes", async () => {
  let count = 0;
  await mock(
    async () => {
      count++;
      return sse(frame("error", { code: "authentication" }));
    },
    async () => {
      const events = [];
      await run(new AbortController().signal, (event) => events.push(event));
      assert.equal(events[0].code, "authentication");
      assert.equal(count, 1);
    },
  );
});
test("aborting a session suppresses delta/completion frames already queued in the same chunk", async () => {
  const controller = new AbortController();
  const events = [];
  await mock(
    async () =>
      sse(
        frame("started", { userMessage: message }) +
          frame("delta", { text: "private late data" }),
      ),
    async () => {
      await assert.rejects(
        run(controller.signal, (event) => {
          events.push(event.event);
          controller.abort();
        }),
        (error) => error.name === "AbortError",
      );
      assert.deepEqual(events, ["started"]);
    },
  );
});
for (const status of [204, 200, 401, 403, 503]) {
  test(`browser Stop ${status} is checked and is never retried`, async () => {
    let count = 0;
    await mock(
      async (path, options) => {
        count++;
        assert.equal(path, "/resources/generate");
        assert.equal(options.headers["X-CSRF-TOKEN"], "current");
        return status === 204
          ? new Response(null, { status })
          : Response.json(
              { code: status === 401 ? "unauthenticated" : "forbidden" },
              { status },
            );
      },
      async () => {
        if (status === 204)
          assert.deepEqual(await cancelGeneration(id, key, "current"), {
            acknowledged: true,
          });
        else
          await assert.rejects(
            cancelGeneration(id, key, "current"),
            GenerationError,
          );
        assert.equal(count, 1);
      },
    );
  });
}
test("missing browser CSRF cannot generate or cancel and never fetches a replacement token", async () => {
  await mock(
    async () => assert.fail("No unsafe request or hidden token bootstrap"),
    async () => {
      await assert.rejects(
        generate(
          id,
          key,
          "Fixture",
          new AbortController().signal,
          () => {},
          "",
        ),
        GenerationError,
      );
      await assert.rejects(cancelGeneration(id, key, ""), GenerationError);
    },
  );
});
test("logout quiescence aborts only streams; account invalidation separately aborts all scoped work", () => {
  const session = createSessionLifecycle();
  const stream = new AbortController();
  session.registerStreamCleanup(() => stream.abort());
  session.quiesceStreams();
  assert.equal(stream.signal.aborted, true);
  assert.equal(session.signal.aborted, false);
  session.dispose();
  assert.equal(session.signal.aborted, true);
});

test("a late HTTP 401 from a disposed stream cannot expire a new account", async () => {
  const previous = globalThis.window;
  const target = new EventTarget();
  globalThis.window = target;
  let signals = 0;
  target.addEventListener("mortis:auth-expired", () => signals++);
  const controller = new AbortController();
  try {
    await mock(
      async () => {
        controller.abort();
        return Response.json(
          { code: "unauthenticated" },
          { status: 401, headers: { "X-Mortis-Auth": "expired" } },
        );
      },
      async () => {
        await assert.rejects(
          run(controller.signal),
          (error) => error.name === "AbortError",
        );
        assert.equal(signals, 0);
      },
    );
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});
