import { openCharacter, test, expect } from "./fixtures";
const fixture = "http://127.0.0.1:4199";
const id = "12345678-1234-1234-1234-123456789012";
const input = {
  name: "Protected fixture",
  description: "",
  avatar: "leaf",
  personality: "",
  systemPrompt: "",
};
test("authenticated feature CRUD and search use the caller session and CSRF", async ({
  page,
}) => {
  const token = (await (await page.request.get("/auth/csrf")).json()).token;
  const headers = { "X-CSRF-TOKEN": token };
  const created = await page.request.post("/resources/mutations", {
    headers,
    data: { operation: "character.create", input },
  });
  expect(created.status()).toBe(200);
  const character = (await created.json()).value;
  const updated = await page.request.post("/resources/mutations", {
    headers,
    data: {
      operation: "character.update",
      id: character.id,
      expectedUpdatedAt: character.updatedAt,
      input: { ...input, name: "Renamed" },
    },
  });
  expect(updated.status()).toBe(200);
  expect((await updated.json()).value.name).toBe("Renamed");
  const search = await page.request.get("/resources/chat-search?q=fixture");
  expect(search.status()).toBe(200);
  expect((await search.json()).error).toBe(null);
  const removed = await page.request.post("/resources/mutations", {
    headers,
    data: { operation: "character.delete", id: character.id },
  });
  expect(removed.status()).toBe(200);
  expect((await removed.json()).ok).toBe(true);
});
test("missing/invalid CSRF and ownership 403 never become successful mutations", async ({
  page,
}) => {
  const data = { operation: "character.create", input };
  const missing = await page.request.post("/resources/mutations", { data });
  expect(missing.status()).toBe(403);
  expect((await missing.json()).error.kind).toBe("csrfInvalid");
  const invalid = await page.request.post("/resources/mutations", {
    headers: { "X-CSRF-TOKEN": "invalid" },
    data,
  });
  expect(invalid.status()).toBe(403);
  expect((await invalid.json()).error.kind).toBe("csrfInvalid");
  const token = (await (await page.request.get("/auth/csrf")).json()).token;
  await page.request.post(`${fixture}/__fault`, {
    data: {
      path: "/api/v1/characters",
      method: "POST",
      status: 403,
      code: "forbidden",
    },
  });
  const forbidden = await page.request.post("/resources/mutations", {
    headers: { "X-CSRF-TOKEN": token },
    data,
  });
  expect(forbidden.status()).toBe(403);
  expect((await forbidden.json()).error.kind).toBe("forbidden");
  expect(forbidden.headers()["x-mortis-auth"]).toBeUndefined();
  expect(
    await (
      await page.request.get(`${fixture}/__seed/api/v1/characters`)
    ).json(),
  ).toEqual([]);
});
test("every non-streaming resource and page action denies anonymous requests as data", async ({
  page,
  context,
}) => {
  await context.clearCookies();
  for (const path of [
    "/resources/chat-search?q=fixture",
    `/resources/portraits/${id}/DEFAULT`,
    `/resources/conversations/${id}/window`,
    `/resources/conversations/${id}/export?format=json`,
  ]) {
    const response = await page.request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(401);
    expect(response.headers().location).toBeUndefined();
    expect(response.headers()["x-mortis-auth"]).toBe("expired");
    expect((await response.json()).error.kind).toBe("unauthenticated");
    expect(response.headers()["cache-control"]).toContain("no-store");
  }
  for (const path of [
    "/resources/mutations",
    `/resources/portraits/${id}/DEFAULT`,
    `/characters/${id}/memories`,
    `/characters/${id}/state`,
    `/characters/${id}/lore`,
    `/conversations/${id}/summary`,
  ]) {
    const response = await page.request.post(
      path + (path.startsWith("/resources/") ? "" : ".data"),
      { data: {}, maxRedirects: 0 },
    );
    expect(response.status(), path).toBe(401);
    expect(response.headers().location).toBeUndefined();
    expect(response.headers()["x-mortis-auth"]).toBe("expired");
  }
});
test("mutation session expiration clears protected UI and does not retry the operation", async ({
  page,
}) => {
  await openCharacter(page);
  // Let the page's own reads finish, so the mutation is what meets the expiry.
  await expect(page.getByText("Neutral · Stranger")).toBeVisible();
  await page.request.post(`${fixture}/__auth/revoke`, {
    data: { reason: "expired" },
  });
  let calls = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/resources/mutations")) calls++;
  });
  await page.getByRole("button", { name: "Start Chat", exact: true }).click();
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fcharacters%2F/);
  await expect(page.getByText("Fixture Member")).toHaveCount(0);
  expect(calls).toBe(1);
});
test("invalid CSRF invalidates the mounted token and requires an explicit reload", async ({
  page,
}) => {
  await openCharacter(page);
  await page.request.post(`${fixture}/__fault`, {
    data: {
      path: "/api/v1/conversations",
      method: "POST",
      status: 403,
      code: "csrf_invalid",
    },
  });
  let calls = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/resources/mutations")) calls++;
  });
  await page.getByRole("button", { name: "Start Chat", exact: true }).click();
  await expect(
    page
      .getByText(
        "The security token is invalid or expired. Reload the page before trying again.",
      )
      .first(),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Loading…", exact: true }),
  ).toBeDisabled();
  expect(calls).toBe(1);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Start Chat", exact: true }),
  ).toBeEnabled();
});
