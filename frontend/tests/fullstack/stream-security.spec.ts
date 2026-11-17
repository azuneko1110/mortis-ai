import { test, expect, api, provider, expire, login } from "./fixtures";
import type { Page, APIRequestContext } from "@playwright/test";
async function start(page: Page, request: APIRequestContext, marker: string) {
  const c = await (
    await request.post(`${api}/conversations`, {
      data: { title: "Private stream" },
    })
  ).json();
  await page.goto(`/?conversation=${c.id}`);
  const input = page.getByRole("textbox", {
    name: "Your message",
    exact: true,
  });
  await input.fill(marker);
  await input.press("Enter");
  await expect(
    page.getByRole("article", { name: "Assistant is generating", exact: true }),
  ).toContainText("local demo");
  return c.id as string;
}
async function count(request: APIRequestContext, marker: string) {
  const calls = await (await request.get(provider)).json();
  return calls.filter(
    (c: { input: { content: string }[] }) => c.input.at(-1)?.content === marker,
  ).length;
}
for (const reason of ["expiry", "logout"])
  test(`${reason} during real SSE clears private output and prevents assistant persistence`, async ({
    page,
    context,
    request,
    accounts,
  }) => {
    const marker = `Private ${reason} [security-slow]`;
    const id = await start(page, request, marker);
    if (reason === "expiry") await expire(context.request);
    else
      await page.getByRole("button", { name: "Log out", exact: true }).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText(marker, { exact: true })).toHaveCount(0);
    // The redirected login page creates its anonymous CSRF session. Let that
    // finish before the fixture uses the same cookie jar for another login.
    await expect(
      page.getByRole("button", { name: "Sign in", exact: true }),
    ).toBeEnabled();
    await login(context.request, accounts[0]);
    await expect
      .poll(
        async () =>
          (
            await (
              await request.get(`${api}/conversations/${id}/messages`)
            ).json()
          ).filter((m: { role: string }) => m.role === "ASSISTANT").length,
      )
      .toBe(0);
    await login(context.request, accounts[1]);
    await page.goto("/");
    await expect(page.getByLabel("Signed-in account").first()).toContainText(
      accounts[1].name,
    );
    expect(
      (
        await context.request.get(
          `/resources/conversations/${id}/export?format=json`,
        )
      ).status(),
    ).toBe(404);
    expect(await count(request, marker)).toBe(1);
  });
test("real provider disconnect is explicit and never automatically retried", async ({
  page,
  request,
  context,
}) => {
  const marker = "Private disconnect [stream-failure]";
  await start(page, request, marker);
  await expect(
    page.getByRole("button", { name: "Retry response", exact: true }),
  ).toBeVisible();
  expect((await context.request.get("/auth/me")).status()).toBe(200);
  expect(await count(request, marker)).toBe(1);
  await page
    .getByRole("button", { name: "Retry response", exact: true })
    .click();
  await expect.poll(() => count(request, marker)).toBe(2);
  await expect(
    page.getByRole("button", { name: "Retry response", exact: true }),
  ).toBeVisible();
  expect(await count(request, marker)).toBe(2);
});
test("real Stop acknowledges 204; invalid CSRF Stop is rejected without another generation", async ({
  page,
  request,
  context,
}) => {
  const marker = "Stop check [security-slow]";
  const id = await start(page, request, marker);
  const bad = await context.request.delete("/resources/generate", {
    headers: { "X-CSRF-TOKEN": "invalid" },
    data: { conversationId: id, requestId: crypto.randomUUID() },
  });
  expect(bad.status()).toBe(403);
  const ack = page.waitForResponse(
    (r) =>
      r.url().endsWith("/resources/generate") &&
      r.request().method() === "DELETE",
  );
  await page
    .getByRole("button", { name: "Stop generating", exact: true })
    .click();
  expect((await ack).status()).toBe(204);
  await expect(
    page.getByRole("button", { name: "Retry response", exact: true }),
  ).toBeVisible();
  expect(await count(request, marker)).toBe(1);
});

test("real SSE delivers ordered incremental frames, persists once, and replays without provider work", async ({
  page,
  request,
  token,
}) => {
  const c = await (
    await request.post(`${api}/conversations`, {
      data: { title: "Ordered SSE" },
    })
  ).json();
  await page.goto("/");
  const marker = "Ordered SSE " + crypto.randomUUID();
  const input = {
    conversationId: c.id,
    requestId: crypto.randomUUID(),
    content: marker,
  };
  const result = await page.evaluate(
    async ({ token, input }) => {
      const response = await fetch("/resources/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-TOKEN": token },
        body: JSON.stringify(input),
      });
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let text = "";
      let chunks = 0;
      let partial = false;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks++;
        text += decoder.decode(value, { stream: true });
        if (/event:\s*delta/.test(text) && !/event:\s*completed/.test(text))
          partial = true;
      }
      return {
        status: response.status,
        cache: response.headers.get("Cache-Control"),
        type: response.headers.get("Content-Type"),
        text,
        chunks,
        partial,
      };
    },
    { token, input },
  );
  expect(result.status).toBe(200);
  expect(result.type).toContain("text/event-stream");
  expect(result.cache).toContain("no-store");
  expect(result.partial).toBe(true);
  expect(result.chunks).toBeGreaterThan(1);
  const events = Array.from(
    result.text.matchAll(/event:\s*(\w+)/g),
    (m) => m[1],
  );
  expect(events[0]).toBe("started");
  expect(events.at(-1)).toBe("completed");
  expect(events).toContain("delta");
  expect(result.text).not.toContain("PRIVATE_REASONING_NOT_VISIBLE");
  const replay = await request.post("/resources/generate", { data: input });
  expect(await replay.text()).toMatch(/event:\s*completed/);
  expect(await count(request, marker)).toBe(1);
  expect(
    (
      await (await request.get(`${api}/conversations/${c.id}/messages`)).json()
    ).map((m: { role: string }) => m.role),
  ).toEqual(["USER", "ASSISTANT"]);
});

test("browser Stop reports a real backend CSRF rejection without claiming cancellation", async ({
  page,
  request,
}) => {
  const marker = "Rejected Stop " + crypto.randomUUID() + " [security-slow]";
  await start(page, request, marker);
  await page.route("**/resources/generate", async (route) => {
    if (route.request().method() === "DELETE")
      await route.continue({
        headers: { ...route.request().headers(), "x-csrf-token": "invalid" },
      });
    else await route.continue();
  });
  const rejected = page.waitForResponse(
    (r) =>
      r.url().endsWith("/resources/generate") &&
      r.request().method() === "DELETE",
  );
  await page
    .getByRole("button", { name: "Stop generating", exact: true })
    .click();
  expect((await rejected).status()).toBe(403);
  await expect(
    page.getByText(
      "Stream stopped locally. Remote cancellation was not acknowledged.",
    ),
  ).toBeVisible();
  expect(await count(request, marker)).toBe(1);
});
