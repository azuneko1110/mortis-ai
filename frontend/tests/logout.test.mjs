import { test } from "node:test";
import assert from "node:assert/strict";
import {
  requestLogout,
  logoutAndVerify,
  LogoutFailure,
} from "../app/lib/auth/logout.client.ts";
import { createSessionLifecycle } from "../app/lib/auth/session-lifecycle.ts";
async function withFetch(mock, run) {
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}
test("logout sends caller CSRF once and requires exact 204", async () => {
  let calls = 0;
  await withFetch(
    async (path, options) => {
      calls++;
      assert.equal(path, "/auth/logout");
      assert.equal(options.method, "POST");
      assert.equal(options.headers["X-CSRF-TOKEN"], "current-token");
      assert.equal(options.credentials, "same-origin");
      assert.equal(options.cache, "no-store");
      return new Response(null, {
        status: 204,
        headers: {
          "Set-Cookie":
            "MORTIS_SESSION=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax",
        },
      });
    },
    async () => {
      assert.equal(await logoutAndVerify("current-token"), "logout");
      assert.equal(calls, 1);
    },
  );
});
for (const [status, code, kind] of [
  [200, null, "unexpected"],
  [401, "unauthenticated", "unauthenticated"],
  [403, "csrf_invalid", "csrfInvalid"],
  [403, "forbidden", "forbidden"],
  [429, "rate_limited", "rateLimited"],
  [503, "backend_unavailable", "unavailable"],
]) {
  test(`logout ${status}/${code} is failure, never assumed success`, async () => {
    await withFetch(
      async () =>
        Response.json(
          { code, detail: "private session and stack" },
          { status },
        ),
      async () => {
        await assert.rejects(
          requestLogout("fixture"),
          (error) =>
            error instanceof LogoutFailure &&
            error.kind === kind &&
            !error.message.includes("private"),
        );
      },
    );
  });
}
test("missing CSRF cannot issue logout or mint a token", async () => {
  await withFetch(
    async () => assert.fail("No backend operation or token bootstrap"),
    async () => {
      await assert.rejects(
        requestLogout(null),
        (error) => error.kind === "csrfInvalid",
      );
    },
  );
});
test("network failure remains failure when session verification fails", async () => {
  const calls = [];
  await withFetch(
    async (path) => {
      calls.push(path);
      throw new TypeError("private connection details");
    },
    async () => {
      await assert.rejects(
        logoutAndVerify("fixture"),
        (error) =>
          error instanceof LogoutFailure && error.kind === "unavailable",
      );
      assert.deepEqual(calls, ["/auth/logout", "/auth/me"]);
    },
  );
});
for (const status of [401, 403, 503]) {
  test(`failed logout ${status} can clear UI only after independent 401 confirmation`, async () => {
    const calls = [];
    await withFetch(
      async (path) => {
        calls.push(path);
        return Response.json(
          {},
          { status: path === "/auth/me" ? 401 : status },
        );
      },
      async () => {
        assert.equal(await logoutAndVerify("fixture"), "expired");
        assert.deepEqual(calls, ["/auth/logout", "/auth/me"]);
      },
    );
  });
}
test("logout 401 with a still-active session remains an error", async () => {
  await withFetch(
    async (path) =>
      Response.json({}, { status: path === "/auth/me" ? 200 : 401 }),
    async () => {
      await assert.rejects(
        logoutAndVerify("fixture"),
        (error) => error.kind === "unauthenticated",
      );
    },
  );
});
test("cleanup aborts pending work, clears registered private caches and is idempotent", () => {
  const scope = createSessionLifecycle();
  const drafts = new Map([["private", "draft"]]);
  const retries = new Set(["private"]);
  let aborted = 0;
  scope.signal.addEventListener("abort", () => aborted++);
  scope.register(() => drafts.clear());
  scope.register(() => {
    throw new Error("private");
  });
  scope.register(() => retries.clear());
  scope.dispose();
  scope.dispose();
  assert.equal(aborted, 1);
  assert.equal(drafts.size, 0);
  assert.equal(retries.size, 0);
  let late = 0;
  scope.register(() => late++);
  assert.equal(late, 1);
});
test("account cleanup scopes are isolated and support unregistering", () => {
  const old = createSessionLifecycle(),
    current = createSessionLifecycle();
  let cleaned = 0;
  const unregister = old.register(() => cleaned++);
  unregister();
  old.dispose();
  assert.equal(cleaned, 0);
  assert.equal(old.signal.aborted, true);
  assert.equal(current.signal.aborted, false);
});
test("aborted logout does not launch a session probe or retry", async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  await withFetch(
    async () => {
      calls++;
      throw new Error("aborted");
    },
    async () => {
      await assert.rejects(logoutAndVerify("fixture", controller.signal));
      assert.equal(calls, 1);
    },
  );
});
