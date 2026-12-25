import { test } from "node:test";
import assert from "node:assert/strict";
import {
  loader as getCsrf,
  action as csrfAction,
} from "../app/routes/auth-csrf.ts";
import {
  loader as loginLoader,
  action as login,
} from "../app/routes/auth-login.ts";
import { loader as me, action as meAction } from "../app/routes/auth-me.ts";
import {
  loader as logoutLoader,
  action as logout,
} from "../app/routes/auth-logout.ts";

import {
  loader as passwordLoader,
  action as password,
} from "../app/routes/auth-password.ts";

const profile = {
  id: "12345678-1234-1234-1234-123456789012",
  email: "member@example.test",
  displayName: "Member 中文",
  role: "MEMBER",
  status: "ACTIVE",
};
const credentials = {
  email: "member@example.test",
  password: "fixture password",
};
const csrf = {
  token: "fixture-token",
  headerName: "X-CSRF-TOKEN",
  parameterName: "_csrf",
};
const cookie = (value) =>
  `MORTIS_SESSION=${value}; Path=/; HttpOnly; Secure; SameSite=Lax`;
const json = (body, status = 200, cookies = [], extra = {}) => {
  const headers = new Headers({ "Content-Type": "application/json", ...extra });
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(JSON.stringify(body), { status, headers });
};
const request = (
  path,
  { method = "GET", session, token, body, headers = {} } = {},
) =>
  new Request(`https://mortis.example/auth/${path}`, {
    method,
    headers: {
      ...(session
        ? { Cookie: `other=private; MORTIS_SESSION=${session}` }
        : {}),
      ...(token ? { "X-CSRF-TOKEN": token } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
const mutation = (path, overrides = {}) =>
  request(path, {
    method: "POST",
    session: "before",
    token: csrf.token,
    ...(path === "login" ? { body: credentials } : {}),
    ...overrides,
  });
async function withFetch(mock, run) {
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}
async function expectError(response, status, code, cookies = []) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(response.headers.getSetCookie(), cookies);
  assert.equal(response.headers.get("Location"), null);
  assert.deepEqual(await response.json(), { code });
}

test("CSRF initialization returns its contract and separate session cookies without caching", async () => {
  const cookies = [
    cookie("initial"),
    "fixture=ok; Expires=Wed, 01 Jan 2031 00:00:00 GMT; Path=/",
  ];
  await withFetch(
    async (url, options) => {
      assert.equal(url.pathname, "/api/auth/csrf");
      assert.equal(options.method, "GET");
      assert.equal(options.headers.Cookie, undefined);
      assert.equal(options.headers["X-CSRF-TOKEN"], undefined);
      return json({ ...csrf, internal: "must not escape" }, 200, cookies);
    },
    async () => {
      const response = await getCsrf({ request: request("csrf") });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Cache-Control"), "no-store");
      assert.match(response.headers.get("Content-Type"), /application\/json/);
      assert.deepEqual(response.headers.getSetCookie(), cookies);
      assert.deepEqual(await response.json(), csrf);
    },
  );
});

test("login forwards submitted CSRF/session, preserves password, strips extras and rotates session", async () => {
  await withFetch(
    async (url, options) => {
      assert.equal(url.pathname, "/api/auth/login");
      assert.equal(options.method, "POST");
      assert.equal(options.headers.Cookie, "MORTIS_SESSION=before");
      assert.equal(options.headers["X-CSRF-TOKEN"], csrf.token);
      assert.deepEqual(JSON.parse(options.body), {
        ...credentials,
        password: "  fixture password  ",
      });
      return json(
        {
          ...profile,
          passwordHash: "private",
          sessionId: "private",
          securityVersion: 7,
        },
        200,
        [cookie("rotated")],
      );
    },
    async () => {
      const response = await login({
        request: mutation("login", {
          body: {
            email: " member@example.test ",
            password: "  fixture password  ",
            role: "ADMIN",
            returnTo: "https://evil.example",
          },
        }),
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Cache-Control"), "no-store");
      assert.equal(response.headers.get("Location"), null);
      assert.deepEqual(response.headers.getSetCookie(), [cookie("rotated")]);
      assert.deepEqual(await response.json(), profile);
    },
  );
});

test("browser cookie roundtrip supports initialization, login, current user and logout", async () => {
  const paths = [];
  await withFetch(
    async (url, options) => {
      paths.push(url.pathname);
      switch (url.pathname) {
        case "/api/auth/csrf":
          if (options.headers.Cookie === "MORTIS_SESSION=authenticated")
            return json({ ...csrf, token: "post-login-token" });
          return json(csrf, 200, [cookie("initial")]);
        case "/api/auth/login":
          assert.equal(options.headers.Cookie, "MORTIS_SESSION=initial");
          assert.equal(options.headers["X-CSRF-TOKEN"], csrf.token);
          return json(profile, 200, [cookie("authenticated")]);
        case "/api/auth/me":
          assert.equal(options.headers.Cookie, "MORTIS_SESSION=authenticated");
          assert.equal(options.headers["X-CSRF-TOKEN"], undefined);
          return json(profile);
        case "/api/auth/logout":
          assert.equal(options.headers.Cookie, "MORTIS_SESSION=authenticated");
          assert.equal(options.headers["X-CSRF-TOKEN"], "post-login-token");
          return new Response(null, {
            status: 204,
            headers: {
              "Set-Cookie":
                "MORTIS_SESSION=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax",
            },
          });
        default:
          assert.fail("Unexpected backend call");
      }
    },
    async () => {
      const initial = await getCsrf({ request: request("csrf") });
      const token = (await initial.json()).token;
      const initialSession = initial.headers
        .getSetCookie()[0]
        .split(";")[0]
        .split("=")[1];
      const loggedIn = await login({
        request: mutation("login", { session: initialSession, token }),
      });
      const session = loggedIn.headers
        .getSetCookie()[0]
        .split(";")[0]
        .split("=")[1];
      const current = await me({ request: request("me", { session }) });
      assert.equal(current.headers.get("Cache-Control"), "no-store");
      assert.deepEqual(await current.json(), profile);
      // Login resets CSRF: refresh explicitly with the newly rotated cookie.
      const refreshed = await getCsrf({
        request: request("csrf", { session }),
      });
      const logoutToken = (await refreshed.json()).token;
      const loggedOut = await logout({
        request: mutation("logout", { session, token: logoutToken }),
      });
      assert.equal(loggedOut.status, 204);
      assert.equal(await loggedOut.text(), "");
      assert.equal(loggedOut.headers.get("Cache-Control"), "no-store");
      assert.match(loggedOut.headers.getSetCookie()[0], /Max-Age=0/);
      assert.match(loggedOut.headers.getSetCookie()[0], /Secure/);
      assert.equal(loggedOut.headers.get("Content-Type"), null);
      assert.deepEqual(paths, [
        "/api/auth/csrf",
        "/api/auth/login",
        "/api/auth/me",
        "/api/auth/csrf",
        "/api/auth/logout",
      ]);
    },
  );
});

for (const [handler, endpoint, method] of [
  [login, "login", "POST"],
  [me, "me", "GET"],
  [logout, "logout", "POST"],
]) {
  test(`${endpoint} preserves 401 and error cookies without exposing backend details`, async () => {
    const cookies = [cookie("error-session")];
    await withFetch(
      async () =>
        json(
          { code: "unauthenticated", detail: "private stack/password/token" },
          401,
          cookies,
        ),
      async () => {
        await expectError(
          await handler({
            request: method === "POST" ? mutation(endpoint) : request(endpoint),
          }),
          401,
          endpoint === "login" ? "invalid_credentials" : "unauthenticated",
          cookies,
        );
      },
    );
  });
}

test("login preserves throttling code, Retry-After and error-response cookies", async () => {
  await withFetch(
    async () =>
      json(
        { code: "login_rate_limited", detail: "private" },
        429,
        [cookie("limited")],
        { "Retry-After": "60" },
      ),
    async () => {
      const response = await login({ request: mutation("login") });
      assert.equal(response.headers.get("Retry-After"), "60");
      await expectError(response, 429, "login_rate_limited", [
        cookie("limited"),
      ]);
    },
  );
});

for (const [handler, endpoint] of [
  [login, "login"],
  [logout, "logout"],
]) {
  test(`${endpoint} rejects missing CSRF without issuing backend calls`, async () => {
    await withFetch(
      async () => assert.fail("No automatic CSRF initialization or mutation"),
      async () => {
        await expectError(
          await handler({ request: mutation(endpoint, { token: undefined }) }),
          403,
          "csrf_invalid",
        );
      },
    );
  });
  test(`${endpoint} preserves invalid-CSRF failures and cookie deletion`, async () => {
    const deletion = "MORTIS_SESSION=; Max-Age=0; Path=/; HttpOnly";
    await withFetch(
      async (_url, options) => {
        assert.equal(options.headers["X-CSRF-TOKEN"], "invalid");
        return json({ code: "csrf_invalid", detail: "private" }, 403, [
          deletion,
        ]);
      },
      async () => {
        await expectError(
          await handler({ request: mutation(endpoint, { token: "invalid" }) }),
          403,
          "csrf_invalid",
          [deletion],
        );
      },
    );
  });
}

test("forbidden errors stay 403", async () => {
  await withFetch(
    async () => json({ code: "forbidden" }, 403),
    async () => {
      await expectError(await me({ request: request("me") }), 403, "forbidden");
    },
  );
});

test("invalid login input is rejected locally without leaking rejected values", async () => {
  const invalid = [
    null,
    [],
    {},
    { ...credentials, email: "invalid" },
    { ...credentials, password: " " },
    { ...credentials, password: 42 },
    { ...credentials, email: `${"x".repeat(255)}@example.test` },
    { ...credentials, password: "x".repeat(1025) },
  ];
  await withFetch(
    async () => assert.fail("Invalid input must not reach the backend"),
    async () => {
      for (const body of invalid)
        await expectError(
          await login({ request: mutation("login", { body }) }),
          400,
          "invalid_request",
        );
      for (const [body, contentType] of [
        ["{", "application/json"],
        ["email=secret&password=secret", "application/x-www-form-urlencoded"],
      ])
        await expectError(
          await login({
            request: new Request("https://mortis.example/auth/login", {
              method: "POST",
              headers: {
                "Content-Type": contentType,
                "X-CSRF-TOKEN": csrf.token,
              },
              body,
            }),
          }),
          400,
          "invalid_request",
        );
    },
  );
});

for (const [status, expected] of [
  [400, 400],
  [500, 502],
  [502, 502],
  [503, 503],
]) {
  test(`backend ${status} produces safe ${expected} with cookies and no-store`, async () => {
    await withFetch(
      async () =>
        json(
          {
            detail: "private exception",
            errors: { "private rejected field": "password" },
          },
          status,
          [cookie("error")],
        ),
      async () => {
        await expectError(
          await login({ request: mutation("login") }),
          expected,
          expected === 400 ? "invalid_request" : "backend_unavailable",
          [cookie("error")],
        );
      },
    );
  });
}

test("backend connection failure does not report logout success", async () => {
  await withFetch(
    async () => {
      throw new TypeError("private backend URL and stack");
    },
    async () => {
      await expectError(
        await logout({ request: mutation("logout") }),
        503,
        "backend_unavailable",
      );
    },
  );
});

for (const [handler, endpoint, body] of [
  [getCsrf, "csrf", { token: "private" }],
  [me, "me", { ...profile, id: "bad" }],
  [logout, "logout", { success: false }],
]) {
  test(`${endpoint} rejects malformed success contracts and retains cookies`, async () => {
    await withFetch(
      async () => json(body, 200, [cookie("malformed")]),
      async () => {
        await expectError(
          await handler({
            request:
              endpoint === "logout" ? mutation(endpoint) : request(endpoint),
          }),
          502,
          "backend_unavailable",
          [cookie("malformed")],
        );
      },
    );
  });
}

test("concurrent users keep request cookies, CSRF and response rotations isolated", async () => {
  await withFetch(
    async (_url, options) => {
      const session = options.headers.Cookie.split("=")[1];
      assert.equal(options.headers["X-CSRF-TOKEN"], `token-${session}`);
      await new Promise((resolve) => setImmediate(resolve));
      return json({ ...profile, displayName: session }, 200, [
        cookie(`rotated-${session}`),
      ]);
    },
    async () => {
      const results = await Promise.all(
        ["alice", "bob"].map((session) =>
          login({
            request: mutation("login", { session, token: `token-${session}` }),
          }),
        ),
      );
      for (const [index, session] of ["alice", "bob"].entries()) {
        assert.deepEqual(results[index].headers.getSetCookie(), [
          cookie(`rotated-${session}`),
        ]);
        assert.equal((await results[index].json()).displayName, session);
      }
    },
  );
});

test("logout requires exactly 204, even when an unexpected 200 has a null body", async () => {
  await withFetch(
    async () => json(null, 200, [cookie("unexpected")]),
    async () => {
      await expectError(
        await logout({ request: mutation("logout") }),
        502,
        "backend_unavailable",
        [cookie("unexpected")],
      );
    },
  );
});

test("unsupported methods return 405 with Allow and no-store without backend calls", async () => {
  await withFetch(
    async () => assert.fail("Wrong methods must not reach backend"),
    async () => {
      for (const [handler, endpoint, method, allow] of [
        [loginLoader, "login", "GET", "POST"],
        [logoutLoader, "logout", "GET", "POST"],
        [passwordLoader, "password", "GET", "POST"],
        [csrfAction, "csrf", "POST", "GET, HEAD"],
        [meAction, "me", "POST", "GET, HEAD"],
        [login, "login", "DELETE", "POST"],
      ]) {
        const response = await handler({
          request: request(endpoint, { method }),
        });
        assert.equal(response.headers.get("Allow"), allow);
        await expectError(response, 405, "method_not_allowed");
      }
    },
  );
});

test("HEAD keeps resource headers and cookies while omitting the body", async () => {
  await withFetch(
    async () => json(csrf, 200, [cookie("head")]),
    async () => {
      const response = await getCsrf({
        request: request("csrf", { method: "HEAD" }),
      });
      assert.equal(response.status, 200);
      assert.equal(await response.text(), "");
      assert.equal(response.headers.get("Cache-Control"), "no-store");
      assert.deepEqual(response.headers.getSetCookie(), [cookie("head")]);
    },
  );
});

test("password change forwards only its two fields and maps rejections to safe codes", async () => {
  const body = {
    currentPassword: "current passphrase",
    newPassword: "replacement passphrase",
  };
  const change = (extra = {}) =>
    password({
      request: mutation("password", { body: { ...body, ...extra } }),
    });
  await withFetch(
    async (url, options) => {
      assert.equal(url.pathname, "/api/auth/password");
      assert.equal(options.headers["X-CSRF-TOKEN"], csrf.token);
      assert.deepEqual(JSON.parse(options.body), body);
      return new Response(null, { status: 204 });
    },
    async () => assert.equal((await change({ role: "ADMIN" })).status, 204),
  );
  for (const [status, problem, expected, code] of [
    [
      400,
      { errors: { currentPassword: "x" } },
      400,
      "invalid_current_password",
    ],
    [400, { errors: { newPassword: "x" } }, 400, "invalid_new_password"],
    [401, { code: "unauthenticated" }, 401, "unauthenticated"],
    [429, { code: "rate_limited" }, 429, "rate_limited"],
    [500, { detail: "private" }, 503, "backend_unavailable"],
  ])
    await withFetch(
      async () => json(problem, status),
      async () => {
        const response = await change();
        assert.deepEqual(await response.json(), { code });
        if (status !== 500) assert.equal(response.status, expected);
      },
    );
  await withFetch(
    async () => assert.fail("Invalid input must not reach backend"),
    async () =>
      expectError(await change({ newPassword: 1 }), 400, "invalid_request"),
  );
});
