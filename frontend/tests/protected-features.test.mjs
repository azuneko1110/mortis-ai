import { test } from "node:test";
import assert from "node:assert/strict";
import { featureRoute } from "../app/lib/auth/feature.server.ts";
import { binaryHeaders } from "../app/lib/auth/binary.server.ts";
import { mutate } from "../app/lib/api/mutation.client.ts";
import {
  resourceFetch,
  authExpiredEvent,
} from "../app/lib/auth/response.client.ts";
const user = {
  id: "12345678-1234-1234-1234-123456789012",
  email: "member@example.test",
  displayName: "Member",
  role: "MEMBER",
  status: "ACTIVE",
};
const json = (value, status = 200, cookies = [], extra = {}) => {
  const headers = new Headers({ ...extra });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return Response.json(value, { status, headers });
};
const request = (session = "fixture", token = "caller-token") =>
  new Request("https://mortis.example/resources/mutations", {
    method: "POST",
    headers: {
      Cookie: `other=private; MORTIS_SESSION=${session}`,
      ...(token ? { "X-CSRF-TOKEN": token } : {}),
    },
  });
const failure = (error) => ({ ok: false, error });
async function withFetch(mock, run) {
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}

for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
  test(`authenticated ${method} forwards only scoped session and caller CSRF`, async () => {
    const calls = [];
    await withFetch(
      async (url, options) => {
        calls.push(url.pathname);
        assert.equal(options.headers.Cookie, "MORTIS_SESSION=fixture");
        if (url.pathname === "/api/auth/me") {
          assert.equal(options.headers["X-CSRF-TOKEN"], undefined);
          return json(user);
        }
        assert.equal(options.method, method);
        assert.equal(options.headers["X-CSRF-TOKEN"], "caller-token");
        return method === "DELETE"
          ? new Response(null, { status: 204 })
          : json({ id: user.id });
      },
      async () => {
        const result = await featureRoute(
          request(),
          async (client) => ({
            ok: true,
            value: await client.request("/api/v1/characters", (v) => v, {
              method,
            }),
          }),
          failure,
        );
        assert.equal(result.data.ok, true);
        assert.equal(result.init.status, 200);
        assert.deepEqual(calls, ["/api/auth/me", "/api/v1/characters"]);
      },
    );
  });
}
test("anonymous resource requests return explicit JSON/data 401 and error cookies, never HTML redirects", async () => {
  await withFetch(
    async (url) => {
      assert.equal(url.pathname, "/api/auth/me");
      return json({ code: "unauthenticated", detail: "private" }, 401, [
        "MORTIS_SESSION=; Max-Age=0; Path=/",
      ]);
    },
    async () => {
      const result = await featureRoute(
        request(),
        async () => assert.fail("No protected operation"),
        failure,
      );
      assert.equal(result.init.status, 401);
      assert.equal(result.init.headers.get("X-Mortis-Auth"), "expired");
      assert.equal(result.init.headers.get("Location"), null);
      assert.deepEqual(result.init.headers.getSetCookie(), [
        "MORTIS_SESSION=; Max-Age=0; Path=/",
      ]);
      assert.deepEqual(result.data, {
        ok: false,
        error: { kind: "unauthenticated" },
      });
    },
  );
});
test("missing CSRF cannot reach a backend mutation", async () => {
  let calls = 0;
  await withFetch(
    async () => {
      calls++;
      return json(user);
    },
    async () => {
      const result = await featureRoute(
        request("fixture", null),
        (client) =>
          client.request("/api/v1/characters", (v) => v, { method: "POST" }),
        failure,
      );
      assert.equal(result.init.status, 403);
      assert.equal(result.data.error.kind, "csrfInvalid");
      assert.equal(calls, 1);
    },
  );
});
test("router form's submitted token is forwarded as X-CSRF-TOKEN without token fetching", async () => {
  await withFetch(
    async (url, options) => {
      if (url.pathname === "/api/auth/me") return json(user);
      assert.equal(options.headers["X-CSRF-TOKEN"], "form-token");
      return json({});
    },
    async () => {
      const result = await featureRoute(
        request("fixture", null),
        async (client, csrf) => {
          csrf("form-token");
          return client.request("/api/v1/characters", (v) => v, {
            method: "POST",
          });
        },
        failure,
      );
      assert.equal(result.init.status, 200);
    },
  );
});
for (const [status, code, kind, expired] of [
  [403, "csrf_invalid", "csrfInvalid", false],
  [403, "forbidden", "forbidden", false],
  [401, "unauthenticated", "unauthenticated", true],
  [401, "generation_authentication", "authentication", false],
]) {
  test(`${code} remains distinct with its HTTP status and response cookies`, async () => {
    await withFetch(
      async (url) =>
        url.pathname === "/api/auth/me"
          ? json(user)
          : json({ code, detail: "private stack" }, status, [
              "MORTIS_SESSION=rotated; Path=/; HttpOnly",
            ]),
      async () => {
        const result = await featureRoute(
          request(),
          (client) =>
            client.request("/api/v1/characters", (v) => v, { method: "PUT" }),
          failure,
        );
        assert.equal(result.init.status, status);
        assert.equal(result.init.headers.has("X-Mortis-Auth"), expired);
        assert.equal(result.data.error.kind, kind);
        assert.deepEqual(result.init.headers.getSetCookie(), [
          "MORTIS_SESSION=rotated; Path=/; HttpOnly",
        ]);
        assert.equal(JSON.stringify(result.data).includes("private"), false);
      },
    );
  });
}
test("rate limits retain Retry-After; unavailable backend stays 503", async () => {
  for (const status of [429, 503]) {
    await withFetch(
      async () =>
        json({ code: "private" }, status, [], { "Retry-After": "60" }),
      async () => {
        const result = await featureRoute(request(), async () => ({}), failure);
        assert.equal(result.init.status, status);
        if (status === 429)
          assert.equal(result.init.headers.get("Retry-After"), "60");
      },
    );
  }
  await withFetch(
    async () => {
      throw new TypeError("private host");
    },
    async () => {
      const result = await featureRoute(request(), async () => ({}), failure);
      assert.equal(result.init.status, 503);
      assert.equal(result.data.error.kind, "network");
    },
  );
});
test("concurrent mutations isolate cookies, tokens and cookie rotations", async () => {
  await withFetch(
    async (url, options) => {
      const name = options.headers.Cookie.split("=")[1];
      if (url.pathname === "/api/auth/me") return json(user);
      assert.equal(options.headers["X-CSRF-TOKEN"], `${name}-token`);
      await new Promise((resolve) => setImmediate(resolve));
      return json({ owner: name }, 200, [
        `MORTIS_SESSION=${name}-rotated; Path=/; HttpOnly`,
      ]);
    },
    async () => {
      const results = await Promise.all(
        ["alice", "bob"].map((name) =>
          featureRoute(
            request(name, `${name}-token`),
            (client) =>
              client.request("/api/v1/characters", (v) => v, {
                method: "POST",
              }),
            failure,
          ),
        ),
      );
      for (const [i, name] of ["alice", "bob"].entries()) {
        assert.equal(results[i].data.owner, name);
        assert.deepEqual(results[i].init.headers.getSetCookie(), [
          `MORTIS_SESSION=${name}-rotated; Path=/; HttpOnly`,
        ]);
      }
    },
  );
});
test("portrait upload keeps binary multipart body and caller authentication", async () => {
  const form = new FormData();
  form.set(
    "file",
    new File([new Uint8Array([137, 80, 78, 71])], "fixture.png", {
      type: "image/png",
    }),
  );
  await withFetch(
    async (url, options) => {
      if (url.pathname === "/api/auth/me") return json(user);
      assert.equal(options.body, form);
      assert.equal(options.headers["Content-Type"], undefined);
      assert.equal(options.headers.Cookie, "MORTIS_SESSION=fixture");
      assert.equal(options.headers["X-CSRF-TOKEN"], "caller-token");
      return json({ uploaded: true });
    },
    async () => {
      const result = await featureRoute(
        request(),
        (client) =>
          client.request(
            "/api/v1/characters/fixture/portraits/DEFAULT",
            (v) => v,
            { method: "POST", form },
          ),
        failure,
      );
      assert.equal(result.data.uploaded, true);
    },
  );
});
for (const [type, cache] of [
  ["image/png", "private, no-cache, must-revalidate"],
  ["text/markdown;charset=UTF-8", "no-store"],
]) {
  test(`raw ${type} preserves bytes, language, privacy, downloads and separate cookies`, async () => {
    const bytes = new Uint8Array([1, 2, 3, 255]);
    await withFetch(
      async (url, options) => {
        if (url.pathname === "/api/auth/me") return json(user);
        assert.equal(options.headers.Cookie, "MORTIS_SESSION=fixture");
        assert.equal(options.headers["Accept-Encoding"], "identity");
        const headers = new Headers({
          "Content-Type": type,
          "Content-Length": "4",
          "Cache-Control": cache,
          "Content-Language": "zh-CN",
          ETag: '"fixture"',
          "Content-Disposition": 'attachment; filename="fixture.md"',
        });
        headers.append(
          "Set-Cookie",
          "MORTIS_SESSION=rotated; Path=/; HttpOnly; Secure; SameSite=Lax",
        );
        headers.append(
          "Set-Cookie",
          "fixture=1; Expires=Wed, 01 Jan 2031 00:00:00 GMT; Path=/",
        );
        return new Response(bytes, { headers });
      },
      async () => {
        const response = await featureRoute(
          request(),
          async (client) => {
            const backend = await client.raw("/api/v1/binary", {
              headers: {
                "Accept-Encoding": "identity",
                Cookie: "must-not-forward",
              },
            });
            return new Response(backend.body, {
              headers: binaryHeaders(backend, cache),
            });
          },
          failure,
        );
        assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
        for (const [header, expected] of [
          ["Content-Type", type],
          ["Cache-Control", cache],
          ["Content-Language", "zh-CN"],
          ["Content-Disposition", 'attachment; filename="fixture.md"'],
        ])
          assert.equal(response.headers.get(header), expected);
        assert.equal(response.headers.getSetCookie().length, 2);
      },
    );
  });
}
test("conditional portrait 304 preserves session cookies, ETag and private caching", async () => {
  await withFetch(
    async (url, options) => {
      if (url.pathname === "/api/auth/me") return json(user);
      assert.equal(options.headers["If-None-Match"], '"fixture"');
      return new Response(null, {
        status: 304,
        headers: {
          ETag: '"fixture"',
          "Cache-Control": "private, no-cache, must-revalidate",
          "Set-Cookie": "MORTIS_SESSION=refreshed; Path=/",
        },
      });
    },
    async () => {
      const response = await featureRoute(
        request(),
        async (client) => {
          const backend = await client.raw("/portrait", {
            headers: { "If-None-Match": '"fixture"' },
          });
          return new Response(null, {
            status: backend.status,
            headers: binaryHeaders(
              backend,
              "private, no-cache, must-revalidate",
            ),
          });
        },
        failure,
      );
      assert.equal(response.status, 304);
      assert.equal(await response.text(), "");
      assert.equal(response.headers.get("ETag"), '"fixture"');
      assert.equal(response.headers.getSetCookie().length, 1);
    },
  );
});
test("successful redirects preserve Location, language, no-store and rotated cookies", async () => {
  await withFetch(
    async () => json(user, 200, ["MORTIS_SESSION=rotated; Path=/"]),
    async () => {
      const response = await featureRoute(
        request(),
        async () =>
          new Response(null, {
            status: 303,
            headers: { Location: "/characters", "Content-Language": "en" },
          }),
        failure,
      );
      assert.equal(response.status, 303);
      assert.equal(response.headers.get("Location"), "/characters");
      assert.equal(response.headers.get("Cache-Control"), "private, no-store");
      assert.equal(response.headers.get("Content-Language"), "en");
      assert.equal(response.headers.getSetCookie().length, 1);
    },
  );
});
test("browser mutations use supplied CSRF once and never retry an invalid token", async () => {
  let calls = 0;
  await withFetch(
    async (path, options) => {
      calls++;
      assert.equal(path, "/resources/mutations");
      assert.equal(options.headers["X-CSRF-TOKEN"], "current-token");
      assert.equal(options.credentials, "same-origin");
      return json({ ok: false, error: { kind: "csrfInvalid" } }, 403);
    },
    async () => {
      const result = await mutate(
        { operation: "conversation.delete", id: user.id },
        undefined,
        "current-token",
      );
      assert.equal(result.error.kind, "csrfInvalid");
      assert.equal(calls, 1);
    },
  );
});
test("only explicit session-expiry responses emit the browser authentication signal", async () => {
  const previous = globalThis.window;
  const target = new EventTarget();
  globalThis.window = target;
  let signals = 0;
  target.addEventListener(authExpiredEvent, () => signals++);
  try {
    for (const session of [false, true])
      await withFetch(
        async () =>
          json(
            { error: { kind: session ? "unauthenticated" : "authentication" } },
            401,
            [],
            session ? { "X-Mortis-Auth": "expired" } : {},
          ),
        async () => {
          await resourceFetch("/resources/example");
        },
      );
    assert.equal(signals, 1);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});
