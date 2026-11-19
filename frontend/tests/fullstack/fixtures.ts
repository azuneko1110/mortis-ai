import { test as base, expect, type APIRequestContext } from "@playwright/test";
import { readFileSync, lstatSync, mkdirSync } from "node:fs";
import { join } from "node:path";
export const httpsOrigin = process.env.MORTIS_HTTPS_ORIGIN;
if (
  httpsOrigin &&
  (process.env.MORTIS_HTTPS_DISPOSABLE !== "1" ||
    !/^https:\/\/localhost:\d{5}$/.test(httpsOrigin))
)
  throw new Error("Only a disposable loopback HTTPS origin is supported");
export const api = httpsOrigin
  ? `${httpsOrigin}/__verify/backend/api/v1`
  : `http://127.0.0.1:${process.env.MORTIS_FULLSTACK_BACKEND_PORT ?? 58089}/api/v1`;
export const provider = httpsOrigin
  ? `${httpsOrigin}/__verify/provider`
  : `http://127.0.0.1:${process.env.MORTIS_FULLSTACK_PROVIDER_PORT ?? 54198}`;
export function isBackendRequest(url: string) {
  const target = new URL(url),
    backend = new URL(api);
  return (
    target.origin === backend.origin &&
    (target.pathname === backend.pathname ||
      target.pathname.startsWith(backend.pathname + "/"))
  );
}
export type Account = { email: string; password: string; name: string };
let nextFixtureLogin = 0;
export async function login(request: APIRequestContext, account: Account) {
  // All HTTPS BFF logins share an IP. Pace fixture setup below the unchanged
  // production 30/minute limit; never retry a rejected login or mutation.
  if (httpsOrigin) {
    const delay = Math.max(0, nextFixtureLogin - Date.now());
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    nextFixtureLogin = Date.now() + 2500;
  }
  const initial = await (await request.get("/auth/csrf")).json();
  const response = await request.post("/auth/login", {
    headers: { "X-CSRF-TOKEN": initial.token },
    data: { email: account.email, password: account.password },
  });
  expect(response.status()).toBe(200);
  return (await (await request.get("/auth/csrf")).json()).token as string;
}
export async function fixtureData(request: APIRequestContext) {
  const ready = await (
    await request.get(
      `http://127.0.0.1:${process.env.MORTIS_FULLSTACK_READY_PORT ?? 54175}/ready`,
    )
  ).json();
  const dir = ready.directory;
  const stat = lstatSync(dir);
  if (
    !ready.ready ||
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    stat.uid !== process.getuid!() ||
    stat.mode & 0o077
  )
    throw new Error("Unverified private fixture directory");
  const value = JSON.parse(
    readFileSync(join(dir, "identities.json"), "utf8"),
  ) as {
    accounts: Account[];
    pool: Account[][];
    pilotCharacter: string | null;
  };
  return { ...value, directory: dir };
}
export const test = base.extend<{ accounts: Account[]; token: string }>({
  accounts: async ({ context }, use) => {
    const { pool, directory: dir } = await fixtureData(context.request);
    for (let index = 0; index < pool.length; index++) {
      try {
        mkdirSync(join(dir, `claimed-${index}`));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
        throw error;
      }
      await use(pool[index]);
      return;
    }
    throw new Error("Disposable identity pool exhausted");
  },
  token: async ({ context, accounts }, use) => {
    await use(await login(context.request, accounts[0]));
  },
  request: async ({ context, token }, use) => {
    // Positive feature tests explicitly use this authenticated client. Security tests
    // use context.request directly to retain missing/invalid-token coverage.
    const raw = context.request;
    const proxy = new Proxy(raw, {
      get(target, key) {
        if (
          ["get", "post", "put", "patch", "delete", "head", "fetch"].includes(
            String(key),
          )
        )
          return (url: string, options: Record<string, unknown> = {}) => {
            const method =
              key === "fetch"
                ? String(options.method ?? "GET")
                : String(key).toUpperCase();
            const headers = !["GET", "HEAD"].includes(method)
              ? {
                  "X-CSRF-TOKEN": token,
                  ...((options.headers as object) ?? {}),
                }
              : options.headers;
            return target.fetch(url, {
              ...options,
              method,
              headers,
            } as Parameters<APIRequestContext["fetch"]>[1]);
          };
        return Reflect.get(target, key, target);
      },
    });
    await use(proxy);
  },
  page: async ({ page, token }, use) => {
    void token;
    await use(page);
  },
});
export { expect };

export async function expire(request: APIRequestContext) {
  const origin = `http://127.0.0.1:${process.env.MORTIS_FULLSTACK_READY_PORT ?? 54175}`;
  const { directory } = await (await request.get(`${origin}/ready`)).json();
  const { controlKey } = JSON.parse(
    readFileSync(join(directory, "identities.json"), "utf8"),
  );
  const { id } = await (await request.get("/auth/me")).json();
  expect(
    (
      await request.post(`${origin}/expire/${id}`, {
        headers: { "X-Fixture-Key": controlKey },
      })
    ).status(),
  ).toBe(204);
}
