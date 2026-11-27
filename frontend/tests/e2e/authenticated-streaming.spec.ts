import {
  chatTest as test,
  expect,
  input,
  userMessages,
  finishReply,
} from "./fixtures";
import type { Page } from "@playwright/test";
const fixture = "http://127.0.0.1:4199";
async function stats(page: Page) {
  return (await page.request.get(`${fixture}/__generation-stats`)).json();
}
async function start(page: Page) {
  const request = page.waitForRequest(
    (request) =>
      request.url().endsWith("/resources/generate") &&
      request.method() === "POST",
  );
  await input(page).fill("Private streaming fixture");
  await input(page).press("Enter");
  const result = await request;
  await expect(userMessages(page)).toHaveCount(1);
  await expect(input(page)).toHaveValue("");
  return result.postDataJSON() as {
    conversationId: string;
    requestId: string;
    content: string;
  };
}
test("authenticated generation preserves SSE headers and delivers deltas incrementally", async ({
  page,
}) => {
  const response = page.waitForResponse(
    (response) =>
      response.url().endsWith("/resources/generate") &&
      response.request().method() === "POST",
  );
  await start(page);
  const headers = (await response).headers();
  expect(headers["content-type"]).toContain("text/event-stream");
  expect(headers["cache-control"]).toContain("no-store");
  await page.request.post(`${fixture}/__delta`);
  await expect(
    page.getByRole("article", { name: "Assistant is generating", exact: true }),
  ).toContainText("你好");
  expect((await stats(page)).starts).toBe(1);
  await finishReply(page);
});
test("missing and invalid CSRF do not start a provider", async ({ page }) => {
  const id = "12345678-1234-1234-1234-123456789012";
  const data = { conversationId: id, requestId: id, content: "Never generate" };
  const cases: Record<string, string>[] = [{}, { "X-CSRF-TOKEN": "invalid" }];
  for (const headers of cases) {
    const response = await page.request.post("/resources/generate", {
      data,
      headers,
    });
    expect(response.status()).toBe(403);
    expect((await response.json()).code).toBe("csrfInvalid");
  }
  expect((await stats(page)).starts).toBe(0);
});
test("anonymous generation and Stop return 401 data before SSE", async ({
  page,
  context,
}) => {
  await context.clearCookies();
  const id = "12345678-1234-1234-1234-123456789012";
  for (const method of ["POST", "DELETE"]) {
    const response = await page.request.fetch("/resources/generate", {
      method,
      data: { conversationId: id, requestId: id, content: "Never generate" },
    });
    expect(response.status()).toBe(401);
    expect(response.headers()["content-type"]).toContain("application/json");
    expect((await response.json()).code).toBe("unauthenticated");
  }
  expect((await stats(page)).starts).toBe(0);
});
for (const [status, code] of [
  [503, "unavailable"],
  [403, "forbidden"],
] as const) {
  test(`Stop ${status} keeps local abort distinct from remote acknowledgement`, async ({
    page,
  }) => {
    const request = await start(page);
    await page.request.post(`${fixture}/__fault`, {
      data: {
        method: "DELETE",
        path: `/generations/${request.requestId}`,
        status,
        code,
      },
    });
    await page
      .getByRole("button", { name: "Stop generating", exact: true })
      .click();
    await expect(
      page.getByText(
        "Stream stopped locally. Remote cancellation was not acknowledged.",
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Retry response", exact: true }),
    ).toBeVisible();
    expect((await stats(page)).starts).toBe(1);
    await expect(page.getByLabel("Signed-in account").first()).toContainText(
      "Fixture Member",
    );
  });
}
test("Stop session expiry clears the account without retrying generation", async ({
  page,
}) => {
  const request = await start(page);
  await page.request.post(`${fixture}/__fault`, {
    data: {
      method: "DELETE",
      path: `/generations/${request.requestId}`,
      status: 401,
      code: "unauthenticated",
    },
  });
  await page
    .getByRole("button", { name: "Stop generating", exact: true })
    .click();
  await expect(page).toHaveURL(/\/login\?returnTo=/);
  expect((await stats(page)).starts).toBe(1);
});
test("Retry uses CSRF and never replays a rejection or duplicates the saved user", async ({
  page,
}) => {
  await page.request.post(`${fixture}/__fault`, {
    data: { method: "POST", path: "/messages", role: "ASSISTANT", status: 500 },
  });
  const request = await start(page);
  await finishReply(page);
  await page.request.post(`${fixture}/__fault`, {
    data: {
      method: "POST",
      path: "/generate",
      status: 403,
      code: "csrf_invalid",
    },
  });
  let posts = 0;
  page.on("request", (request) => {
    if (
      request.url().endsWith("/resources/generate") &&
      request.method() === "POST"
    )
      posts++;
  });
  await page
    .getByRole("button", { name: "Retry response", exact: true })
    .click();
  await expect(
    page
      .getByText(
        "The security token is invalid or expired. Reload the page before trying again.",
      )
      .first(),
  ).toBeVisible();
  expect(posts).toBe(1);
  expect((await stats(page)).starts).toBe(1);
  const messages = await (
    await page.request.get(
      `${fixture}/__seed/api/v1/conversations/${request.conversationId}/messages`,
    )
  ).json();
  expect(messages).toHaveLength(1);
});
test("session revocation during SSE is confirmed and clears partial private output", async ({
  page,
}) => {
  await start(page);
  await page.request.post(`${fixture}/__delta`);
  await page.request.post(`${fixture}/__auth/revoke`, {
    data: { reason: "expired" },
  });
  await expect(page).toHaveURL(/\/login\?returnTo=/);
  await expect(page.getByText("Private streaming fixture")).toHaveCount(0);
  expect((await stats(page)).stops).toBe(0);
  expect((await stats(page)).starts).toBe(1);
});
test("logout immediately aborts the reader before invalidation and account switching cannot receive late events", async ({
  page,
}) => {
  const request = await start(page);
  await page.request.post(`${fixture}/__delta`);
  let deletes = 0;
  page.on("request", (request) => {
    if (
      request.url().endsWith("/resources/generate") &&
      request.method() === "DELETE"
    )
      deletes++;
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/auth/logout", async (route) => {
    await gate;
    await route.continue();
  });
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await expect.poll(async () => (await stats(page)).active).toBe(0);
  expect((await page.request.get("/auth/me")).status()).toBe(200);
  release();
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeEnabled();
  await page.getByLabel("Email", { exact: true }).fill("friend@example.test");
  await page.getByLabel("Password", { exact: true }).fill("fixture-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Signed-in account").first()).toContainText(
    "Fixture Friend",
  );
  await page.request.post(`${fixture}/__advance`);
  expect(deletes).toBe(0);
  await expect(page.getByText("Private streaming fixture")).toHaveCount(0);
  await expect(
    page
      .getByRole("navigation", { name: "Main navigation", exact: true })
      .getByRole("list")
      .getByRole("button", { name: "New chat", exact: true }),
  ).toHaveCount(0);
  const foreign = await page.request.get(
    `/resources/conversations/${request.conversationId}/export?format=json`,
  );
  expect(foreign.status()).toBe(404);
});
test("an ordinary stream disconnect does not expire an active session or retry a provider", async ({
  page,
}) => {
  await start(page);
  await page.request.post(`${fixture}/__delta`);
  await expect(
    page.getByRole("article", { name: "Assistant is generating", exact: true }),
  ).toContainText("你好");
  let release!: () => void;
  const recovery = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/*.data*", async (route) => {
    if (route.request().method() === "GET") await recovery;
    await route.continue();
  });
  const history = page.getByRole("region", {
    name: "Conversation history",
    exact: true,
  });
  const notice = page.getByRole("region", {
    name: "Response interrupted",
    exact: true,
  });
  try {
    await page.request.post(`${fixture}/__disconnect`);
    // Keep recovery pending to reproduce CI's overlapping typing/notice statuses.
    await expect(history.getByRole("status")).toBeVisible();
    await expect(notice).toBeVisible();
    await expect(notice.getByRole("status")).toContainText(
      "Response interrupted",
    );
  } finally {
    release();
  }
  await expect(history.getByRole("status")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(
    notice.getByRole("button", { name: "Retry response", exact: true }),
  ).toBeEnabled();
  await expect(page.getByLabel("Signed-in account").first()).toContainText(
    "Fixture Member",
  );
  expect((await stats(page)).starts).toBe(1);
  expect((await stats(page)).stops).toBe(0);
});

test("another authenticated account cannot generate or cancel an owned stream", async ({
  page,
  browser,
}) => {
  const request = await start(page);
  const other = await browser.newContext({ baseURL: "http://127.0.0.1:4173" });
  try {
    const initial = await (await other.request.get("/auth/csrf")).json();
    expect(
      (
        await other.request.post("/auth/login", {
          headers: { "X-CSRF-TOKEN": initial.token },
          data: { email: "friend@example.test", password: "fixture-password" },
        })
      ).status(),
    ).toBe(200);
    const token = (await (await other.request.get("/auth/csrf")).json()).token;
    for (const method of ["POST", "DELETE"]) {
      const response = await other.request.fetch("/resources/generate", {
        method,
        headers: { "X-CSRF-TOKEN": token },
        data: request,
      });
      expect(response.status()).toBe(404);
    }
    expect((await stats(page)).starts).toBe(1);
    expect((await stats(page)).stops).toBe(0);
    await finishReply(page);
  } finally {
    await other.close();
  }
});

test("failed logout leaves an explicitly retryable local abort without replaying a provider", async ({
  page,
}) => {
  await start(page);
  await page.request.post(`${fixture}/__fault`, {
    data: { method: "POST", path: "/api/auth/logout", status: 503 },
  });
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(
    page
      .getByText(
        "Unable to confirm logout. Your session may still be active. Please try again.",
      )
      .first(),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Retry response", exact: true }),
  ).toBeVisible();
  expect((await stats(page)).starts).toBe(1);
  expect((await stats(page)).stops).toBe(0);
  await page
    .getByRole("button", { name: "Retry response", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Stop generating", exact: true }),
  ).toBeVisible();
  await finishReply(page);
  expect((await stats(page)).starts).toBe(2);
  await expect(userMessages(page)).toHaveCount(1);
});
