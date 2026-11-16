import { test } from "node:test";
import assert from "node:assert/strict";
import {
  apiRequest,
  ApiError,
  safeError,
} from "../app/lib/api/client.server.ts";
import {
  character,
  conversation,
  message,
  list,
  empty,
} from "../app/lib/api/models.ts";

const original = globalThis.fetch;
const baseURL = "http://127.0.0.1:8080";
async function withFetch(mock, run) {
  globalThis.fetch = mock;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}
const json = (value) =>
  new Response(JSON.stringify(value), {
    headers: { "Content-Type": "application/json" },
  });
const expectKind = (kind) => (error) =>
  error instanceof ApiError && error.kind === kind;

test("API serializes writes and validates successful JSON", async () => {
  await withFetch(
    async (url, options) => {
      assert.equal(url.pathname, "/api/v1/example");
      assert.equal(options.method, "POST");
      assert.equal(options.body, '{"title":"你好"}');
      assert.equal(options.headers["Content-Type"], "application/json");
      assert.equal(options.redirect, "error");
      return json(["ok"]);
    },
    async () =>
      assert.deepEqual(
        await apiRequest(
          "/api/v1/example",
          list((v) => String(v)),
          { baseURL, method: "POST", body: { title: "你好" } },
        ),
        ["ok"],
      ),
  );
});
test("API handles empty 204 DELETE without parsing JSON", async () =>
  withFetch(
    async () => new Response(null, { status: 204 }),
    async () =>
      assert.equal(
        await apiRequest("/example", empty, { baseURL, method: "DELETE" }),
        null,
      ),
  ));
for (const [status, kind] of [
  [400, "validation"],
  [404, "notFound"],
  [503, "unavailable"],
  [500, "unexpected"],
  [409, "unexpected"],
]) {
  test(`API normalizes ProblemDetail ${status} and excludes internal details`, async () =>
    withFetch(
      async () =>
        new Response(
          JSON.stringify({
            detail: "private stack trace",
            errors: { name: "invalid" },
          }),
          { status, headers: { "Content-Type": "application/problem+json" } },
        ),
      async () => {
        await assert.rejects(
          apiRequest("/example", (v) => v, { baseURL }),
          (error) => {
            assert.ok(expectKind(kind)(error));
            assert.deepEqual(safeError(error), { kind, fields: ["name"] });
            assert.ok(!error.message.includes("private"));
            return true;
          },
        );
      },
    ));
}
test("API normalizes network failure", async () =>
  withFetch(
    async () => {
      throw new TypeError("connection refused");
    },
    async () =>
      assert.rejects(
        apiRequest("/example", (v) => v, { baseURL }),
        expectKind("network"),
      ),
  ));
test("API aborts slow requests on timeout", async () =>
  withFetch(
    async (_url, { signal }) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(json({})), 100);
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(signal.reason);
        });
      }),
    async () =>
      assert.rejects(
        apiRequest("/example", (v) => v, { baseURL, timeout: 5 }),
        expectKind("timeout"),
      ),
  ));
test("API respects caller cancellation", async () => {
  const c = new AbortController();
  c.abort();
  await withFetch(
    async (_url, { signal }) => {
      signal.throwIfAborted();
    },
    async () =>
      assert.rejects(
        apiRequest("/example", (v) => v, { baseURL, signal: c.signal }),
        expectKind("cancelled"),
      ),
  );
});
for (const [name, response, parse] of [
  ["HTML", new Response("<html>error</html>"), (v) => v],
  [
    "broken JSON",
    new Response("{broken", {
      headers: { "Content-Type": "application/json" },
    }),
    (v) => v,
  ],
  ["wrong response shape", json({}), list(character)],
]) {
  test(`API rejects ${name}`, async () =>
    withFetch(
      async () => response,
      async () =>
        assert.rejects(
          apiRequest("/example", parse, { baseURL }),
          expectKind("unexpected"),
        ),
    ));
}
test("API runtime adapters preserve IDs/timestamps and map roles explicitly", () => {
  const id = "12345678-1234-1234-1234-123456789012",
    timestamp = "2026-11-14T00:00:00.123456Z";
  assert.equal(
    message({
      id,
      conversationId: id,
      role: "ASSISTANT",
      content: "hello",
      createdAt: timestamp,
    }).role,
    "assistant",
  );
  assert.throws(() =>
    message({
      id,
      conversationId: id,
      role: "SYSTEM",
      content: "hello",
      createdAt: timestamp,
    }),
  );
  assert.throws(() =>
    conversation({
      id: "legacy-id",
      title: "hello",
      characterId: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    }),
  );
  assert.equal(
    character({
      id,
      name: "Luna",
      description: "",
      avatar: null,
      personality: "",
      systemPrompt: "",
      createdAt: timestamp,
      updatedAt: timestamp,
    }).createdAt,
    timestamp,
  );
});

test("character PUT serializes only writable DTO fields even from a response-backed form", async () => {
  const { charactersApi } = await import("../app/lib/api/characters.server.ts");
  const value = {
    id: "12345678-1234-1234-1234-123456789012",
    name: "Luna",
    description: "",
    avatar: null,
    personality: "Kind",
    systemPrompt: "",
    initiative: "HIGH",
    expressionStyle: "ROLEPLAY",
    responseLength: "DETAILED",
    internalMonologueEnabled: true,
    createdAt: "2026-11-14T00:00:00Z",
    updatedAt: "2026-11-14T00:00:00Z",
  };
  await withFetch(
    async (_url, options) => {
      assert.equal(options.method, "PUT");
      assert.deepEqual(JSON.parse(options.body), {
        name: "Luna",
        description: "",
        avatar: null,
        personality: "Kind",
        systemPrompt: "",
        initiative: "HIGH",
        expressionStyle: "ROLEPLAY",
        responseLength: "DETAILED",
        internalMonologueEnabled: true,
      });
      return json(value);
    },
    async () =>
      assert.equal((await charactersApi.update(value.id, value)).id, value.id),
  );
});

test("API timeout also covers a stalled JSON response body", async () =>
  withFetch(
    async (_url, { signal }) =>
      new Response(
        new ReadableStream({
          start(controller) {
            const timer = setTimeout(() => controller.close(), 100);
            signal.addEventListener(
              "abort",
              () => {
                clearTimeout(timer);
                controller.error(signal.reason);
              },
              { once: true },
            );
          },
        }),
        { headers: { "Content-Type": "application/json" } },
      ),
    async () =>
      assert.rejects(
        apiRequest("/example", (v) => v, { baseURL, timeout: 5 }),
        expectKind("timeout"),
      ),
  ));

test("API distinguishes overlapping legacy imports from other conflicts", async () =>
  withFetch(
    async () =>
      new Response(JSON.stringify({ code: "legacy_import_overlap" }), {
        status: 409,
        headers: { "Content-Type": "application/problem+json" },
      }),
    async () =>
      assert.rejects(
        apiRequest("/example", (v) => v, { baseURL }),
        expectKind("importConflict"),
      ),
  ));
test("API treats request-size rejections as validation errors", async () =>
  withFetch(
    async () =>
      new Response("{}", {
        status: 413,
        headers: { "Content-Type": "application/problem+json" },
      }),
    async () =>
      assert.rejects(
        apiRequest("/example", (v) => v, { baseURL }),
        expectKind("validation"),
      ),
  ));

test("initiative response parsing accepts levels, preserves old responses and rejects unsupported settings", () => {
  const value = {
    id: "12345678-1234-1234-1234-123456789012",
    name: "Quiet",
    description: "",
    avatar: null,
    personality: "Reserved",
    systemPrompt: "Brief",
    createdAt: "2026-11-14T00:00:00Z",
    updatedAt: "2026-11-14T00:00:00Z",
  };
  assert.equal(character(value).initiative, "LOW");
  for (const initiative of ["LOW", "MEDIUM", "HIGH"])
    assert.equal(character({ ...value, initiative }).initiative, initiative);
  for (const initiative of [null, "OFF", "high", 0])
    assert.throws(() => character({ ...value, initiative }));
});

test("expression response settings default safely and reject unknown enum or monologue values", () => {
  const value = {
    id: "12345678-1234-1234-1234-123456789012",
    name: "Quiet",
    description: "",
    avatar: null,
    personality: "Reserved",
    systemPrompt: "Brief",
    createdAt: "2026-11-14T00:00:00Z",
    updatedAt: "2026-11-14T00:00:00Z",
  };
  assert.equal(character(value).expressionStyle, "DIALOGUE");
  assert.equal(character(value).responseLength, "MEDIUM");
  assert.equal(character(value).internalMonologueEnabled, false);
  for (const expressionStyle of ["DIALOGUE", "ROLEPLAY", "LIGHT_NOVEL"])
    assert.equal(
      character({ ...value, expressionStyle }).expressionStyle,
      expressionStyle,
    );
  for (const responseLength of ["SHORT", "MEDIUM", "DETAILED"])
    assert.equal(
      character({ ...value, responseLength }).responseLength,
      responseLength,
    );
  for (const fields of [
    { expressionStyle: "HTML" },
    { responseLength: "LONG" },
    { internalMonologueEnabled: "true" },
    { expressionStyle: 0 },
  ])
    assert.throws(() => character({ ...value, ...fields }));
});

// Request-scoped authentication: all traffic below is mocked.
const { createApiClient, ApiAuthError } =
  await import("../app/lib/api/client.server.ts");
const incoming = (headers = {}, signal) =>
  new Request("http://127.0.0.1:5173/resources/example", { headers, signal });
const identity = (value) => value;
const scoped = (headers = {}, signal) =>
  createApiClient(incoming(headers, signal), { baseURL });
const cookieResponse = (values, status = 200, value = {}) => {
  const headers = new Headers({ "Content-Type": "application/json" });
  for (const cookie of values) headers.append("Set-Cookie", cookie);
  return new Response(status === 204 ? null : JSON.stringify(value), {
    status,
    headers,
  });
};

test("scoped API forwards only the exact session cookie without decoding it", async () => {
  await withFetch(
    async (_url, { headers }) => {
      assert.equal(headers.Cookie, "MORTIS_SESSION=opaque%2Bvalue==");
      assert.equal(headers.Authorization, undefined);
      return json({});
    },
    () =>
      scoped({
        Cookie:
          "language=zh; NOT_MORTIS_SESSION=no; MORTIS_SESSION=opaque%2Bvalue==; analytics=no",
        Authorization: "Bearer unrelated",
      }).request("/api/auth/me", identity),
  );
});
for (const cookie of [
  undefined,
  "language=en",
  "MORTIS_SESSION=",
  "MORTIS_SESSION=first; MORTIS_SESSION=second",
  "MORTIS_SESSION=invalid value",
  "mortis_session=wrong-case",
]) {
  test(`scoped API omits missing, invalid or ambiguous session cookie (${cookie ?? "absent"})`, async () => {
    await withFetch(
      async (_url, { headers }) => {
        assert.equal(headers.Cookie, undefined);
        return json({});
      },
      () =>
        scoped(cookie === undefined ? {} : { Cookie: cookie }).request(
          "/api/auth/csrf",
          identity,
        ),
    );
  });
}

test("concurrent clients isolate input headers and backend cookie collections", async () => {
  const aRequest = incoming({
    Cookie: "MORTIS_SESSION=user-a",
    "X-CSRF-TOKEN": "token-a",
  });
  const a = createApiClient(aRequest, { baseURL });
  const b = scoped({
    Cookie: "MORTIS_SESSION=user-b",
    "X-CSRF-TOKEN": "token-b",
  });
  aRequest.headers.set("Cookie", "MORTIS_SESSION=changed-after-capture");
  await withFetch(
    async (_url, { headers }) => {
      const user = headers.Cookie.endsWith("user-a") ? "a" : "b";
      assert.equal(headers["X-CSRF-TOKEN"], `token-${user}`);
      await new Promise((resolve) =>
        setTimeout(resolve, user === "a" ? 10 : 1),
      );
      return cookieResponse([
        `MORTIS_SESSION=rotated-${user}; Path=/; HttpOnly`,
      ]);
    },
    async () => {
      await Promise.all([
        a.request("/example", identity, { method: "POST" }),
        b.request("/example", identity, { method: "POST" }),
      ]);
      assert.deepEqual(a.responseHeaders().getSetCookie(), [
        "MORTIS_SESSION=rotated-a; Path=/; HttpOnly",
      ]);
      assert.deepEqual(b.responseHeaders().getSetCookie(), [
        "MORTIS_SESSION=rotated-b; Path=/; HttpOnly",
      ]);
    },
  );
});

test("multiple Set-Cookie values preserve Expires commas, rotation, deletion and security attributes", async () => {
  const cookies = [
    "MORTIS_SESSION=rotated; Path=/; Secure; HttpOnly; SameSite=Lax",
    "auxiliary=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/; Secure",
  ];
  const client = scoped({ Cookie: "MORTIS_SESSION=old" });
  await withFetch(
    async () => cookieResponse(cookies),
    () =>
      client.request("/api/auth/login", identity, {
        method: "POST",
        csrfToken: "submitted-token",
      }),
  );
  const original = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "private, no-store",
    "Content-Language": "zh-CN",
    Vary: "Cookie, Accept-Language",
    Location: "/characters",
  });
  original.append("Set-Cookie", "language=zh; Path=/");
  const headers = client.responseHeaders(original);
  for (const name of [
    "Content-Type",
    "Cache-Control",
    "Content-Language",
    "Vary",
    "Location",
  ])
    assert.equal(headers.get(name), original.get(name));
  assert.deepEqual(headers.getSetCookie(), ["language=zh; Path=/", ...cookies]);
  assert.deepEqual(original.getSetCookie(), ["language=zh; Path=/"]);
});

test("logout preserves a deletion cookie on 204", async () => {
  const deletion = "MORTIS_SESSION=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax";
  const client = scoped({
    Cookie: "MORTIS_SESSION=old",
    "X-CSRF-TOKEN": "submitted",
  });
  await withFetch(
    async () => cookieResponse([deletion], 204),
    () => client.request("/api/auth/logout", empty, { method: "POST" }),
  );
  const response = client.respond(new Response(null, { status: 204 }));
  assert.equal(response.status, 204);
  assert.deepEqual(response.headers.getSetCookie(), [deletion]);
});

for (const [status, code, kind] of [
  [401, "unauthenticated", "unauthenticated"],
  [401, "invalid_credentials", "unauthenticated"],
  [403, "forbidden", "forbidden"],
  [403, "csrf_invalid", "csrfInvalid"],
]) {
  test(`application ${code} rejects with a typed error and preserves error cookies`, async () => {
    const client = scoped({ Cookie: "MORTIS_SESSION=expired" });
    const cookie = "MORTIS_SESSION=; Max-Age=0; Path=/; HttpOnly";
    await withFetch(
      async () =>
        cookieResponse([cookie], status, {
          code,
          detail: "private backend detail",
        }),
      async () => {
        await assert.rejects(client.request("/example", identity), (error) => {
          assert.ok(error instanceof ApiAuthError);
          assert.equal(error.kind, kind);
          assert.equal(error.status, status);
          assert.equal(error.message, kind);
          assert.throws(
            () => safeError(error),
            (e) => e === error,
          );
          assert.ok(!JSON.stringify(error).includes("expired"));
          return true;
        });
        const response = client.respond(
          Response.json(
            { code: kind },
            { status, headers: { "Cache-Control": "no-store" } },
          ),
        );
        assert.equal(response.status, status);
        assert.deepEqual(response.headers.getSetCookie(), [cookie]);
        assert.equal(response.headers.get("Cache-Control"), "no-store");
      },
    );
  });
}

for (const code of [
  "generation_authentication",
  "generation_permissionDenied",
]) {
  test(`${code} remains a provider failure rather than a session failure`, async () => {
    await withFetch(
      async () => cookieResponse([], 502, { code }),
      () =>
        assert.rejects(scoped().request("/example", identity), (error) => {
          assert.ok(error instanceof ApiError);
          assert.ok(!(error instanceof ApiAuthError));
          assert.equal(
            safeError(error).kind,
            code === "generation_authentication"
              ? "authentication"
              : "permissionDenied",
          );
          return true;
        }),
    );
  });
}

test("429 retains Retry-After and cookies without exposing backend details", async () => {
  const client = scoped();
  await withFetch(
    async () => {
      const response = cookieResponse(
        ["MORTIS_SESSION=anonymous; Path=/; HttpOnly"],
        429,
        { code: "login_rate_limited", detail: "private" },
      );
      response.headers.set("Retry-After", "60");
      return response;
    },
    async () => {
      await assert.rejects(
        client.request("/api/auth/login", identity, { method: "POST" }),
        (error) => {
          assert.ok(error instanceof ApiError);
          assert.equal(error.kind, "rateLimited");
          assert.equal(error.status, 429);
          assert.equal(error.retryAfter, "60");
          assert.equal(error.message, "rateLimited");
          return true;
        },
      );
      assert.equal(client.responseHeaders().getSetCookie().length, 1);
    },
  );
});

for (const method of ["POST", "PUT", "PATCH", "DELETE", "post"]) {
  test(`${method} forwards only caller-supplied CSRF and never fetches one`, async () => {
    let calls = 0;
    await withFetch(
      async (_url, options) => {
        calls++;
        assert.equal(options.headers["X-CSRF-TOKEN"], "browser-submitted");
        assert.equal(options.method, method.toUpperCase());
        return json({});
      },
      () =>
        scoped({ "X-CSRF-TOKEN": "browser-submitted" }).request(
          "/example",
          identity,
          { method },
        ),
    );
    assert.equal(calls, 1);
  });
}
for (const method of ["GET", "HEAD", "OPTIONS"]) {
  test(`${method} does not forward an unrelated incoming CSRF header`, async () => {
    await withFetch(
      async (_url, { headers }) => {
        assert.equal(headers["X-CSRF-TOKEN"], undefined);
        return json({});
      },
      () =>
        scoped({ "X-CSRF-TOKEN": "incoming-mutation-token" }).request(
          "/example",
          identity,
          { method },
        ),
    );
  });
}

test("explicit submitted form token is supported; absent tokens remain absent", async () => {
  const seen = [];
  await withFetch(
    async (_url, { headers }) => {
      seen.push(headers["X-CSRF-TOKEN"]);
      return json({});
    },
    async () => {
      const client = scoped();
      await client.request("/example", identity, {
        method: "POST",
        csrfToken: "form-submitted",
      });
      await client.request("/example", identity, { method: "POST" });
    },
  );
  assert.deepEqual(seen, ["form-submitted", undefined]);
});

test("CSRF bootstrap cookie returns to the browser before the next request scope", async () => {
  let calls = 0;
  await withFetch(
    async (url, { headers }) => {
      calls++;
      if (url.pathname === "/api/auth/csrf") {
        assert.equal(headers.Cookie, undefined);
        return cookieResponse(
          ["MORTIS_SESSION=new-anonymous; Path=/; HttpOnly"],
          200,
          { token: "initial-token" },
        );
      }
      assert.equal(headers.Cookie, "MORTIS_SESSION=new-anonymous");
      assert.equal(headers["X-CSRF-TOKEN"], "initial-token");
      return json({ id: "user" });
    },
    async () => {
      const first = scoped();
      const token = await first.request("/api/auth/csrf", identity);
      const browserCookie = first
        .responseHeaders()
        .getSetCookie()[0]
        .split(";")[0];
      const next = scoped({
        Cookie: browserCookie,
        "X-CSRF-TOKEN": token.token,
      });
      assert.deepEqual(
        await next.request("/api/auth/login", identity, {
          method: "POST",
          body: { email: "fixture@example.test", password: "fixture-only" },
        }),
        { id: "user" },
      );
    },
  );
  assert.equal(calls, 2);
});

test("scoped calls retain connection failure and backend-unavailable classifications", async () => {
  await withFetch(
    async () => {
      throw new TypeError("private network diagnostic");
    },
    () =>
      assert.rejects(
        scoped().request("/example", identity),
        expectKind("network"),
      ),
  );
  const client = scoped();
  await withFetch(
    async () => cookieResponse(["MORTIS_SESSION=expired; Max-Age=0"], 503),
    () =>
      assert.rejects(
        client.request("/example", identity),
        expectKind("unavailable"),
      ),
  );
  assert.deepEqual(client.responseHeaders().getSetCookie(), [
    "MORTIS_SESSION=expired; Max-Age=0",
  ]);
});

test("scope cancellation combines the incoming request and per-call signals", async () => {
  for (const cancelIncoming of [true, false]) {
    const incomingController = new AbortController(),
      callController = new AbortController();
    const client = scoped({}, incomingController.signal);
    await withFetch(
      async (_url, { signal }) =>
        new Promise((resolve, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          }),
        ),
      async () => {
        const request = client.request("/example", identity, {
          signal: callController.signal,
        });
        (cancelIncoming ? incomingController : callController).abort();
        await assert.rejects(request, expectKind("cancelled"));
      },
    );
  }
});

test("response helpers seal headers before returning a redirect or streaming body", async () => {
  const client = scoped();
  await withFetch(
    async () => cookieResponse(["MORTIS_SESSION=rotated; Secure; HttpOnly"]),
    () => client.request("/example", identity),
  );
  const redirect = client.respond(
    Response.redirect("http://127.0.0.1:5173/characters", 303),
  );
  assert.equal(redirect.status, 303);
  assert.equal(
    redirect.headers.get("Location"),
    "http://127.0.0.1:5173/characters",
  );
  assert.equal(redirect.headers.getSetCookie().length, 1);
  assert.throws(() => client.responseHeaders(), /already been finalized/);
  assert.throws(
    () => client.respond(new Response(null)),
    /already been finalized/,
  );
  await assert.rejects(
    client.request("/another", identity),
    /already been finalized/,
  );
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("body"));
      controller.close();
    },
  });
  const streamed = scoped().respond(
    new Response(stream, {
      headers: { "Content-Type": "text/plain", "Cache-Control": "no-cache" },
    }),
  );
  assert.equal(streamed.headers.get("Content-Type"), "text/plain");
  assert.equal(await streamed.text(), "body");
  const consumed = new Response("used");
  await consumed.text();
  assert.throws(() => scoped().respond(consumed), /before consuming/);
});

test("pending backend work cannot finalize response headers prematurely", async () => {
  const client = scoped();
  let finish;
  await withFetch(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(json({}));
      }),
    async () => {
      const request = client.request("/example", identity);
      assert.throws(() => client.responseHeaders(), /Await backend requests/);
      finish();
      await request;
      assert.ok(client.responseHeaders() instanceof Headers);
    },
  );
});

test("scoped credentials cannot be forwarded to a different backend origin", async () => {
  let calls = 0;
  await withFetch(
    async () => {
      calls++;
      return json({});
    },
    async () => {
      const client = scoped({
        Cookie: "MORTIS_SESSION=private",
        "X-CSRF-TOKEN": "private",
      });
      for (const path of [
        "https://other.example/api",
        "//other.example/api",
        "http://user:password@127.0.0.1:8080/api",
      ])
        await assert.rejects(
          client.request(path, identity),
          expectKind("unavailable"),
        );
    },
  );
  assert.equal(calls, 0);
});

test("request scope snapshots its backend and cannot override it per call", async () => {
  const config = { baseURL };
  const client = createApiClient(
    incoming({ Cookie: "MORTIS_SESSION=fixture" }),
    config,
  );
  config.baseURL = "https://different.example";
  await withFetch(
    async (url) => {
      assert.equal(url.origin, baseURL);
      return json({});
    },
    () =>
      client.request("/example", identity, {
        baseURL: "https://different.example",
      }),
  );
});

test("cookies survive malformed success bodies and failed runtime adapters", async () => {
  for (const malformed of [true, false]) {
    const client = scoped();
    await withFetch(
      async () => {
        if (malformed)
          return new Response("{broken", {
            headers: {
              "Content-Type": "application/json",
              "Set-Cookie": "MORTIS_SESSION=rotated; HttpOnly",
            },
          });
        return cookieResponse(["MORTIS_SESSION=rotated; HttpOnly"]);
      },
      () =>
        assert.rejects(
          client.request("/example", () => {
            throw new Error("invalid shape");
          }),
          expectKind("unexpected"),
        ),
    );
    assert.deepEqual(client.responseHeaders().getSetCookie(), [
      "MORTIS_SESSION=rotated; HttpOnly",
    ]);
  }
});

test("multipart scope preserves FormData and lets fetch create its boundary", async () => {
  const form = new FormData();
  form.set("file", new Blob(["fixture"], { type: "image/png" }), "fixture.png");
  await withFetch(
    async (_url, options) => {
      assert.equal(options.body, form);
      assert.equal(options.headers["Content-Type"], undefined);
      assert.equal(options.headers.Cookie, "MORTIS_SESSION=fixture");
      assert.equal(options.headers["X-CSRF-TOKEN"], "submitted-form-token");
      return json({});
    },
    () =>
      scoped({ Cookie: "MORTIS_SESSION=fixture" }).request(
        "/example",
        identity,
        { method: "POST", form, csrfToken: "submitted-form-token" },
      ),
  );
});

test("expected success status is checked before parsing and preserves collected cookies", async () => {
  await withFetch(
    async () =>
      new Response("null", {
        headers: {
          "Content-Type": "application/json",
          "Set-Cookie": "MORTIS_SESSION=rotated; Path=/; HttpOnly",
        },
      }),
    async () => {
      const client = scoped();
      await assert.rejects(
        client.request(
          "/example",
          () => assert.fail("Unexpected success status must not be parsed"),
          {
            method: "POST",
            expectedStatus: 204,
          },
        ),
        expectKind("unexpected"),
      );
      assert.deepEqual(client.responseHeaders().getSetCookie(), [
        "MORTIS_SESSION=rotated; Path=/; HttpOnly",
      ]);
    },
  );
});
