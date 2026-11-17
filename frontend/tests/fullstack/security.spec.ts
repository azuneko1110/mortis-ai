import { test, expect, api, login, httpsOrigin } from "./fixtures";

test("login UI, refresh, deep links, invalid credentials and logout invalidate the old session", async ({
  page,
  context,
  accounts,
  browser,
  baseURL,
}) => {
  await context.clearCookies();
  await page.goto("/characters");
  await expect(page).toHaveURL(/\/login\?returnTo=/);
  await page.getByLabel("Email", { exact: true }).fill(accounts[0].email);
  await page.getByLabel("Password", { exact: true }).fill("incorrect-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("Password", { exact: true }).fill(accounts[0].password);
  const old = (await context.cookies()).find(
    (c) => c.name === "MORTIS_SESSION",
  )!.value;
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/characters$/);
  const cookie = (await context.cookies()).find(
    (c) => c.name === "MORTIS_SESSION",
  )!;
  expect(cookie.value !== old).toBe(true);
  expect(cookie.httpOnly).toBe(true);
  expect(cookie.sameSite).toBe("Lax");
  expect(cookie.secure).toBe(Boolean(httpsOrigin));
  await page.reload();
  await expect(page).toHaveURL(/\/characters$/);
  expect((await context.request.get("/auth/me")).status()).toBe(200);
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage)
        .concat(Object.keys(sessionStorage))
        .filter((k) => /csrf|session|password|token/i.test(k)),
    ),
  ).toEqual([]);
  const replay = await browser.newContext({ baseURL });
  await replay.addCookies([cookie]);
  try {
    await page.getByRole("button", { name: "Log out", exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    expect(
      (await context.cookies()).some(
        (c) => c.name === "MORTIS_SESSION" && c.value === cookie.value,
      ),
    ).toBe(false);
    expect((await replay.request.get("/auth/me")).status()).toBe(401);
    await login(context.request, accounts[1]);
    await page.goto("/characters");
    await expect(page.getByLabel("Signed-in account").first()).toContainText(
      accounts[1].name,
    );
  } finally {
    await replay.close();
  }
});

test("real backend ownership protects all indirect resources and ADMIN has no bypass", async ({
  request,
  context,
  browser,
  accounts,
  baseURL,
}) => {
  const other = await browser.newContext({ baseURL });
  const tokenB = await login(other.request, accounts[1]);
  try {
    const a = await (
      await request.post(`${api}/characters`, { data: { name: "Private A" } })
    ).json();
    const conv = await (
      await request.post(`${api}/conversations`, {
        data: { title: "Private A chat", characterId: a.id },
      })
    ).json();
    const b = await (
      await other.request.post(`${api}/characters`, {
        headers: { "X-CSRF-TOKEN": tokenB },
        data: { name: "Private B" },
      })
    ).json();
    for (const suffix of [
      "",
      "/memories",
      "/memory-settings",
      "/memory-capabilities",
      "/lore",
      "/state",
      "/state/evaluations",
      "/portraits",
      "/portraits/DEFAULT",
    ])
      expect(
        (
          await other.request.get(`${api}/characters/${a.id}${suffix}`)
        ).status(),
      ).toBe(404);
    for (const suffix of [
      "",
      "/messages",
      "/messages/window",
      "/summary",
      "/summary-settings",
      "/summary-generations",
      "/export?format=json",
    ])
      expect(
        (
          await other.request.get(`${api}/conversations/${conv.id}${suffix}`)
        ).status(),
      ).toBe(404);
    for (const method of ["PUT", "DELETE"])
      expect(
        (
          await other.request.fetch(`${api}/characters/${a.id}`, {
            method,
            headers: { "X-CSRF-TOKEN": tokenB },
            ...(method === "PUT" ? { data: { name: "Forged" } } : {}),
          })
        ).status(),
      ).toBe(404);
    expect((await request.get(`${api}/characters/${b.id}`)).status()).toBe(404);
    expect((await request.delete(`${api}/characters/${b.id}`)).status()).toBe(
      404,
    );
    for (const path of [
      `/resources/portraits/${a.id}/DEFAULT`,
      `/resources/conversations/${conv.id}/export?format=json`,
      `/resources/chat-search?q=Private&scope=CURRENT_CONVERSATION&conversationId=${conv.id}`,
    ])
      expect((await other.request.get(path)).status()).toBe(404);
    const foreign = await other.request.post("/resources/mutations", {
      headers: { "X-CSRF-TOKEN": tokenB },
      data: { operation: "character.delete", id: a.id },
    });
    expect(foreign.status()).toBe(404);
    expect(
      (await context.request.get(`${api}/characters/${a.id}`)).status(),
    ).toBe(200);
  } finally {
    await other.close();
  }
});

for (const method of ["POST", "PUT", "PATCH", "DELETE"])
  test(`real Spring CSRF rejects missing and invalid ${method} before any mutation`, async ({
    context,
    request,
    token,
  }) => {
    const character = await (
      await request.post(`${api}/characters`, {
        data: { name: "CSRF unchanged" },
      })
    ).json();
    const path =
      method === "POST"
        ? `${api}/characters`
        : `${api}/characters/${character.id}`;
    for (const headers of [{}, { "X-CSRF-TOKEN": "invalid" }] as Record<
      string,
      string
    >[]) {
      const result = await context.request.fetch(path, {
        method,
        headers,
        data: { name: "Unauthorized change" },
      });
      expect(result.status()).toBe(403);
      const text = await result.text();
      expect(text).not.toMatch(
        /password_hash|stackTrace|org\.springframework|jdbc:postgresql/,
      );
    }
    expect(
      (await (await request.get(`${api}/characters/${character.id}`)).json())
        .name,
    ).toBe("CSRF unchanged");
    const valid = await context.request.fetch(path, {
      method,
      headers: { "X-CSRF-TOKEN": token },
      data: { name: "Valid change" },
    });
    // Character PATCH is not part of the backend contract: valid CSRF reaches 405.
    expect(valid.status()).toBe(
      (
        { POST: 201, PUT: 200, PATCH: 405, DELETE: 204 } as Record<
          string,
          number
        >
      )[method],
    );
  });

test("rotation resets CSRF, logout rejects old tokens and anonymous resources return JSON", async ({
  context,
  accounts,
}) => {
  await context.clearCookies();
  const initial = await context.request.get("/auth/csrf");
  expect(initial.headers()["cache-control"]).toContain("no-store");
  const before = (await initial.json()).token;
  expect(
    (
      await context.request.post("/auth/login", {
        headers: { "X-CSRF-TOKEN": before },
        data: { email: accounts[0].email, password: accounts[0].password },
      })
    ).status(),
  ).toBe(200);
  expect(
    (
      await context.request.post("/resources/mutations", {
        headers: { "X-CSRF-TOKEN": before },
        data: { operation: "character.create", input: { name: "Rejected" } },
      })
    ).status(),
  ).toBe(403);
  const fresh = (await (await context.request.get("/auth/csrf")).json()).token;
  const logout = await context.request.post("/auth/logout", {
    headers: { "X-CSRF-TOKEN": fresh },
  });
  expect(logout.status()).toBe(204);
  expect(logout.headers()["set-cookie"]).toMatch(/Max-Age=0/);
  expect(
    (
      await context.request.post("/auth/logout", {
        headers: { "X-CSRF-TOKEN": fresh },
      })
    ).status(),
  ).toBe(403);
  const response = await context.request.get(
    "/resources/chat-search?q=private",
  );
  expect(response.status()).toBe(401);
  expect(response.headers()["content-type"]).toContain("application/json");
});

test("session-expiry fixture rejects unauthenticated control requests", async ({
  context,
  token,
}) => {
  void token;
  const user = await (await context.request.get("/auth/me")).json();
  const control = `http://127.0.0.1:${process.env.MORTIS_FULLSTACK_READY_PORT ?? 54175}`;
  expect(
    (await context.request.post(`${control}/expire/${user.id}`)).status(),
  ).toBe(403);
  expect((await context.request.get("/auth/me")).status()).toBe(200);
});
