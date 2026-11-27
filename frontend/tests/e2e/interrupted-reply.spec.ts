import {
  chatTest as test,
  expect,
  input,
  userMessages,
  assistantMessages,
  finishReply,
  setLanguage,
  expectVisibleFocus,
} from "./fixtures";
import type { Page } from "@playwright/test";

const api = "http://127.0.0.1:4199";
async function interrupt(page: Page) {
  const request = page.waitForRequest(
    (r) => r.url().endsWith("/resources/generate") && r.method() === "POST",
  );
  await input(page).fill("Keep this saved turn");
  await input(page).press("Enter");
  const payload = (await request).postDataJSON();
  await expect(userMessages(page)).toHaveCount(1);
  await expect(input(page)).toHaveValue("");
  await page.request.post(`${api}/__disconnect`);
  await expect(
    page.getByRole("region", { name: "Response interrupted" }),
  ).toBeVisible();
  return payload;
}

for (const theme of ["light", "dark"] as const) {
  for (const width of [320, 1280]) {
    test(`interruption card fits above the composer in ${theme} mode at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await interrupt(page);
      if (width === 320 && theme === "light") await setLanguage(page, "zh-CN");
      const chinese = width === 320 && theme === "light";
      const title = chinese ? "回复中断" : "Response interrupted";
      const description = chinese
        ? "已保存的消息会保留，请重试以确认或完成本轮对话。"
        : "Saved messages are kept. Retry to check or finish this turn.";
      const card = page.getByRole("region", { name: title, exact: true });
      await expect(card.getByRole("heading", { name: title })).toBeVisible();
      await expect(card.getByRole("status")).toContainText(title);
      await expect(card.getByRole("status")).toContainText(description);
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(page.getByRole("status")).toHaveCount(1);
      const retry = card.getByRole("button", {
        name: chinese ? "重试回复" : "Retry response",
        exact: true,
      });
      await expect(retry).toBeEnabled();
      await expect(retry).toBeInViewport();
      const composer = page.getByRole("form", {
        name: chinese ? "消息输入区" : "Message composer",
      });
      await expect(composer).toBeInViewport();
      const box = (await card.boundingBox())!,
        button = (await retry.boundingBox())!,
        form = (await composer.boundingBox())!;
      expect(button.height).toBeGreaterThanOrEqual(44);
      expect(box.y + box.height).toBeLessThanOrEqual(form.y);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await expect(card.locator("svg")).toHaveAttribute("aria-hidden", "true");
      await expect(retry).toHaveCSS("transition-duration", "0s");
    });
  }
}

test("keyboard retry uses the original request once and the notice clears after recovery", async ({
  page,
}) => {
  const original = await interrupt(page);
  const retry = page.getByRole("button", {
    name: "Retry response",
    exact: true,
  });
  await retry.focus();
  await expect(retry).toBeFocused();
  await expectVisibleFocus(retry);
  const requests: unknown[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/resources/generate") && r.method() === "POST")
      requests.push(r.postDataJSON());
  });
  await retry.press("Enter");
  await expect(
    page.getByRole("region", { name: "Response interrupted" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Retry response", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Stop generating", exact: true }),
  ).toBeVisible();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`${api}/__generation-stats`)).json())
          .starts,
    )
    .toBe(2);
  await finishReply(page);
  expect(requests).toEqual([original]);
  await expect(userMessages(page)).toHaveCount(1);
  await expect(assistantMessages(page)).toHaveCount(1);
  await expect(page.getByRole("status")).toHaveCount(0);
  const stats = await (
    await page.request.get(`${api}/__generation-stats`)
  ).json();
  expect(stats.starts).toBe(2);
});

test("rapid clicks during a pending retry cannot submit a second request", async ({
  page,
}) => {
  const original = await interrupt(page);
  let calls = 0,
    release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/resources/generate", async (route) => {
    if (route.request().method() === "POST") {
      calls++;
      expect(route.request().postDataJSON()).toEqual(original);
      await pending;
    }
    await route.continue();
  });
  try {
    await page
      .getByRole("button", { name: "Retry response", exact: true })
      .evaluate((node: HTMLButtonElement) => {
        node.click();
        node.click();
      });
    await expect.poll(() => calls).toBe(1);
    await expect(
      page.getByRole("region", { name: "Response interrupted" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Retry response", exact: true }),
    ).toHaveCount(0);
    release();
    await expect
      .poll(
        async () =>
          (await (await page.request.get(`${api}/__generation-stats`)).json())
            .starts,
      )
      .toBe(2);
    await finishReply(page);
    expect(calls).toBe(1);
    await expect(userMessages(page)).toHaveCount(1);
    await expect(assistantMessages(page)).toHaveCount(1);
  } finally {
    release();
  }
});

test("busy interruption feedback disables retry until existing recovery handling settles", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await input(page).fill("Saved turn with pending recovery");
  await input(page).press("Enter");
  await expect(userMessages(page)).toHaveCount(1);
  await expect(input(page)).toHaveValue("");
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/*.data*", async (route) => {
    if (route.request().method() === "GET") await gate;
    await route.continue();
  });
  try {
    await page.request.post(`${api}/__fault`, {
      data: { role: "ASSISTANT", code: "interrupted" },
    });
    await page.request.post(`${api}/__advance`);
    const card = page.getByRole("region", { name: "Response interrupted" });
    await expect(card).toBeVisible();
    const retry = card.getByRole("button", {
      name: "Retry response",
      exact: true,
    });
    await expect(retry).toBeDisabled();
    await expect(retry).toHaveAttribute("aria-busy", "true");
    await expect(retry.locator("svg")).toHaveCSS("animation-name", "none");
    await retry.evaluate((node: HTMLButtonElement) => node.click());
    expect(
      (await (await page.request.get(`${api}/__generation-stats`)).json())
        .starts,
    ).toBe(1);
    release();
    await expect(retry).toBeEnabled();
    await expect(page.getByRole("status")).toHaveCount(1);
  } finally {
    release();
  }
});

test("an interruption before a saved turn keeps the draft without enabling retry", async ({
  page,
}) => {
  await page.route("**/resources/generate", async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: "",
      });
    } else await route.continue();
  });
  await input(page).fill("Keep this unsaved draft");
  await input(page).press("Enter");
  const card = page.getByRole("region", { name: "Response interrupted" });
  await expect(card).toBeVisible();
  await expect(card.getByRole("button")).toHaveCount(0);
  await expect(input(page)).toHaveValue("Keep this unsaved draft");
  await expect(userMessages(page)).toHaveCount(0);
  expect(
    (await (await page.request.get(`${api}/__generation-stats`)).json()).starts,
  ).toBe(0);
});

test("authoritative deletion retires an interrupted turn and its retry token", async ({
  page,
}) => {
  const { conversationId } = await interrupt(page);
  const retry = page.getByRole("button", { name: "Retry response" });
  await expect(retry).toBeEnabled();
  const path = `/api/v1/conversations/${conversationId}`;
  expect((await page.request.delete(`${api}/__seed${path}`)).ok()).toBe(true);
  const focus = () =>
    page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await focus();
  await expect(page.getByRole("alert").first()).toContainText(
    "no longer exists",
  );
  await expect(retry).toHaveCount(0);

  // Neither read can establish deletion this time. The retired local turn must stay gone.
  for (const read of [path, path + "/messages/window"]) {
    await page.request.post(`${api}/__fault`, {
      data: { path: read, method: "GET", status: 503 },
    });
  }
  await focus();
  await expect(page.getByRole("alert").first()).toContainText(
    "backend is unavailable",
  );
  await expect(userMessages(page)).toHaveCount(0);
  await expect(retry).toHaveCount(0);
});
