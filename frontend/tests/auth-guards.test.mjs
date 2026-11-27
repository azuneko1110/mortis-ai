import { test } from "node:test";
import assert from "node:assert/strict";
import { protectedLoader } from "../app/lib/auth/guard.server.ts";
import { safeReturnTo } from "../app/lib/auth/return-to.ts";
import { authHeaders } from "../app/lib/auth/headers.ts";
import {
  signIn,
  initializeCsrf,
  LoginFailure,
} from "../app/lib/auth/login.client.ts";
const account = {
  id: "12345678-1234-1234-1234-123456789012",
  email: "fixture@example.test",
  displayName: "Fixture",
  role: "MEMBER",
  status: "ACTIVE",
};
const request = (path = "/settings", session = "fixture") =>
  new Request(`https://mortis.example${path}`, {
    headers: { Cookie: `other=private; MORTIS_SESSION=${session}` },
  });
const json = (body, status = 200, cookies = []) => {
  const headers = new Headers({ "Content-Type": "application/json" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return Response.json(body, { status, headers });
};
async function withFetch(mock, run) {
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}
test("returnTo keeps local paths and rejects external, encoded and loop destinations", () => {
  for (const path of [
    "/settings",
    "/?conversation=fixture",
    "/characters/new#details",
  ])
    assert.equal(safeReturnTo(path), path);
  for (const path of [
    null,
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "javascript:alert(1)",
    "/%2f%2fevil.example",
    "/%255cevil.example",
    "/%0d%0aLocation:evil",
    "/login",
    "/a/../login",
    "/%6cogin",
    "/auth/login",
    "/resources/generate",
    " /settings",
    "/\tevil",
    "/%zz",
  ])
    assert.equal(safeReturnTo(path), "/characters", String(path));
});
test("SSR deep-link 401 redirects with safe returnTo and deletion cookies before protected reads", async () => {
  await withFetch(
    async (url) => {
      assert.equal(url.pathname, "/api/auth/me");
      return json({ code: "unauthenticated" }, 401, [
        "MORTIS_SESSION=; Max-Age=0; Path=/",
      ]);
    },
    async () => {
      await assert.rejects(
        protectedLoader(request("/characters/new?draft=1"), () =>
          assert.fail("Private reads must not run"),
        ),
        (response) => {
          assert.equal(response.status, 302);
          assert.equal(
            response.headers.get("Location"),
            "/login?returnTo=%2Fcharacters%2Fnew%3Fdraft%3D1",
          );
          assert.equal(
            response.headers.get("Cache-Control"),
            "private, no-store",
          );
          assert.deepEqual(response.headers.getSetCookie(), [
            "MORTIS_SESSION=; Max-Age=0; Path=/",
          ]);
          return true;
        },
      );
    },
  );
});
test("existing session refresh returns safe identity and authenticated read data", async () => {
  await withFetch(
    async (url, options) => {
      assert.equal(options.headers.Cookie, "MORTIS_SESSION=fixture");
      return json(
        url.pathname === "/api/auth/me"
          ? { ...account, sessionId: "private" }
          : ["owned"],
      );
    },
    async () => {
      const result = await protectedLoader(request(), async (client, user) => ({
        user,
        items: await client.request("/api/v1/characters", (v) => v),
      }));
      assert.deepEqual(result.data, { user: account, items: ["owned"] });
      assert.equal(
        result.init.headers.get("Cache-Control"),
        "private, no-store",
      );
    },
  );
});
test("backend outages remain 503 instead of login redirects", async () => {
  await withFetch(
    async () => {
      throw new TypeError("private host");
    },
    async () => {
      await assert.rejects(
        protectedLoader(request(), () => assert.fail()),
        (response) =>
          response.status === 503 && !response.headers.has("Location"),
      );
    },
  );
});
test("disabled accounts cannot execute protected loaders", async () => {
  await withFetch(
    async () => json({ ...account, status: "DISABLED" }),
    async () => {
      await assert.rejects(
        protectedLoader(request(), () => assert.fail()),
        (response) => response.status === 302,
      );
    },
  );
});
test("parallel loader scopes isolate sessions and response cookies", async () => {
  await withFetch(
    async (_url, options) => {
      const name = options.headers.Cookie.split("=")[1];
      await new Promise((resolve) => setImmediate(resolve));
      return json({ ...account, displayName: name }, 200, [
        `MORTIS_SESSION=${name}-rotated; Path=/`,
      ]);
    },
    async () => {
      const results = await Promise.all(
        ["alice", "bob"].map((name) =>
          protectedLoader(request("/settings", name), (_client, user) => user),
        ),
      );
      for (const [i, name] of ["alice", "bob"].entries()) {
        assert.equal(results[i].data.displayName, name);
        assert.deepEqual(results[i].init.headers.getSetCookie(), [
          `MORTIS_SESSION=${name}-rotated; Path=/`,
        ]);
      }
    },
  );
});
test("late session failures cannot be swallowed; all parallel error cookies settle before redirect", async () => {
  await withFetch(
    async (url) => {
      if (url.pathname === "/api/auth/me") return json(account);
      if (url.pathname === "/first")
        return json({ code: "unauthenticated" }, 401, [
          "fixture=first; Path=/",
        ]);
      await new Promise((resolve) => setTimeout(resolve, 15));
      return json({}, 200, ["fixture=late; Path=/"]);
    },
    async () => {
      await assert.rejects(
        protectedLoader(request(), async (client) => {
          await Promise.all([
            client.request("/first", (v) => v),
            client.request("/late", (v) => v),
          ]).catch(() => null);
          return { items: [] };
        }),
        (response) => {
          assert.equal(response.status, 302);
          assert.deepEqual(response.headers.getSetCookie(), [
            "fixture=first; Path=/",
            "fixture=late; Path=/",
          ]);
          return true;
        },
      );
    },
  );
});
test("provider authentication failures retain existing UI handling without login redirect", async () => {
  await withFetch(
    async (url) =>
      url.pathname === "/api/auth/me"
        ? json(account)
        : json({ code: "generation_authentication" }, 401),
    async () => {
      await assert.rejects(
        protectedLoader(request(), (client) =>
          client.request("/example", (v) => v),
        ),
        (response) =>
          response.status === 401 && !response.headers.has("Location"),
      );
    },
  );
});
test("auth header composition keeps language, vary, cache and separate cookies including errors", () => {
  const parentHeaders = new Headers({
    Vary: "Accept-Language",
    "Content-Language": "zh-CN",
    "Set-Cookie": "parent=1; Path=/",
  });
  const loaderHeaders = new Headers({
    Vary: "Cookie",
    "Set-Cookie": "MORTIS_SESSION=rotated; Path=/",
  });
  const errorHeaders = new Headers({
    "Set-Cookie": "error=1; Expires=Wed, 01 Jan 2031 00:00:00 GMT; Path=/",
  });
  const headers = authHeaders({
    parentHeaders,
    loaderHeaders,
    actionHeaders: new Headers(),
    errorHeaders,
  });
  assert.equal(headers.get("Content-Language"), "zh-CN");
  assert.equal(headers.get("Vary"), "Accept-Language, Cookie");
  assert.equal(headers.get("Cache-Control"), "private, no-store");
  assert.equal(headers.getSetCookie().length, 3);
});
test("login uses resource routes in order, rotates browser session, refreshes CSRF and identity", async () => {
  const calls = [];
  await withFetch(
    async (path, options) => {
      calls.push(path);
      assert.equal(options.credentials, "same-origin");
      assert.equal(options.cache, "no-store");
      if (path === "/auth/login") {
        assert.equal(options.headers["X-CSRF-TOKEN"], "initial");
        assert.deepEqual(JSON.parse(options.body), {
          email: account.email,
          password: "fixture password",
        });
        return json(account);
      }
      return json(
        path === "/auth/csrf"
          ? { token: "fresh", headerName: "X-CSRF-TOKEN" }
          : account,
      );
    },
    async () => {
      assert.deepEqual(
        await signIn(account.email, "fixture password", "initial"),
        account,
      );
      assert.deepEqual(calls, ["/auth/login", "/auth/csrf", "/auth/me"]);
    },
  );
});
for (const [status, code] of [
  [401, "invalid_credentials"],
  [429, "login_rate_limited"],
  [403, "csrf_invalid"],
  [503, "backend_unavailable"],
]) {
  test(`login ${status} is safe and never retried or silently reauthorized`, async () => {
    let count = 0;
    await withFetch(
      async () => {
        count++;
        return Response.json(
          { code, detail: "private" },
          { status, headers: { "Retry-After": "60" } },
        );
      },
      async () => {
        await assert.rejects(
          signIn(account.email, "private", "fixture"),
          (error) =>
            error instanceof LoginFailure &&
            error.code === code &&
            error.retryAfter === "60" &&
            !error.message.includes("private"),
        );
        assert.equal(count, 1);
      },
    );
  });
}
test("CSRF initialization rejects unavailable or malformed resources", async () => {
  await withFetch(
    async () => json({ token: "private", headerName: "wrong" }),
    async () => {
      await assert.rejects(
        initializeCsrf(),
        (error) =>
          error instanceof LoginFailure && error.code === "backend_unavailable",
      );
    },
  );
});
