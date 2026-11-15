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
