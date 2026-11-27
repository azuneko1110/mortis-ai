import { test, expect, type Page } from "@playwright/test";
import { authenticate } from "../e2e/fixtures";
type Control = {
  snapshot: () => {
    calls: { aborted: boolean }[];
    scopes: { aborted: boolean }[];
    cleanups: number;
  };
  resolve: (i: number) => void;
  reject: (i: number) => void;
  end: (i: number) => void;
  expire: () => void;
};
const control = (page: Page) =>
  page.evaluate(() =>
    (
      window as unknown as { strictSessionTest: Control }
    ).strictSessionTest.snapshot(),
  );
async function settle(page: Page, index: number, reject = false) {
  await page.evaluate(
    ({ index, reject }) => {
      const c = (window as unknown as { strictSessionTest: Control })
        .strictSessionTest;
      if (reject) c.reject(index);
      else c.resolve(index);
    },
    { index, reject },
  );
}
async function harness(page: Page, language = "en") {
  await page.route("**/__strict-session*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<html><body><div id="root"></div><script type="module">
        import "/@id/__x00__virtual:react-router/inject-hmr-runtime";
        await import("/tests/support/strict-session.tsx");
      </script></body></html>`,
    }),
  );
  await page.goto(`/__strict-session?lng=${language}`);
  await page.waitForFunction(() => "strictSessionTest" in window);
  await expect
    .poll(async () => (await control(page)).calls.length)
    .toBeGreaterThan(1);
  await expect(page.getByTestId("session")).toHaveText("active");
  return (await control(page)).calls.length - 1;
}
for (const reject of [false, true])
  test(`Strict Mode replaces the disposed scope and ignores aborted initialization ${reject ? "rejection" : "success"}`, async ({
    page,
  }) => {
    const current = await harness(page);
    const state = await control(page);
    expect(state.scopes.some((s) => s.aborted)).toBe(true);
    expect(state.scopes.at(-1)?.aborted).toBe(false);
    expect(state.calls[0].aborted).toBe(true);
    expect(state.cleanups).toBeGreaterThan(0);
    await settle(page, current);
    await expect(page.getByTestId("csrf")).toHaveText("ready");
    await settle(page, 0, reject);
    await expect(page.getByTestId("current-token")).toHaveText("current");
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
test("account replacement ignores old success and unmount aborts the active scope and initialization", async ({
  page,
}) => {
  const old = await harness(page);
  const oldScope = (await control(page)).scopes.length - 1;
  const cleanupCount = (await control(page)).cleanups;
  await page.getByRole("button", { name: "Switch account" }).click();
  await expect
    .poll(async () => (await control(page)).calls.length)
    .toBeGreaterThan(old + 1);
  const current = (await control(page)).calls.length - 1;
  expect((await control(page)).calls[old].aborted).toBe(true);
  await settle(page, current);
  await expect(page.getByTestId("csrf")).toHaveText("ready");
  await settle(page, old);
  await page.evaluate((index) => {
    (window as unknown as { strictSessionTest: Control }).strictSessionTest.end(
      index,
    );
  }, oldScope);
  await expect(page.getByTestId("current-token")).toHaveText("current");
  await expect(page.getByTestId("session")).toHaveText("active");
  expect((await control(page)).cleanups).toBeGreaterThan(cleanupCount);
  await page.getByRole("button", { name: "Unmount" }).click();
  await expect(page.getByTestId("csrf")).toHaveCount(0);
  expect((await control(page)).scopes.every((s) => s.aborted)).toBe(true);
  expect((await control(page)).calls.every((s) => s.aborted)).toBe(true);
});
test("expiration synchronously disposes the replacement scope and pending initialization", async ({
  page,
}) => {
  await harness(page);
  const before = (await control(page)).cleanups;
  const after = await page.evaluate(() => {
    const c = (window as unknown as { strictSessionTest: Control })
      .strictSessionTest;
    c.expire();
    return c.snapshot();
  });
  expect(after.scopes.every((s) => s.aborted)).toBe(true);
  expect(after.calls.every((s) => s.aborted)).toBe(true);
  expect(after.cleanups).toBeGreaterThan(before);
  await expect(page).toHaveURL(/\/login\?returnTo=/);
});
for (const [language, label] of [
  ["en", "Reload to restore secure controls"],
  ["zh-CN", "重新加载以恢复安全操作"],
])
  test(`real initialization rejection is visible with localized recovery (${language})`, async ({
    page,
  }) => {
    const current = await harness(page, language);
    await settle(page, current, true);
    await expect(page.getByTestId("csrf")).toHaveText("failed");
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByRole("button", { name: label })).toBeVisible();
  });
test("a stalled CSRF request reaches a visible deadline and explicit reload recovers", async ({
  page,
}) => {
  await page.request.post("http://127.0.0.1:4199/__reset");
  await authenticate(page);
  // Leave initialization pending. Use the browser's real AbortSignal deadline.
  await page.route("**/auth/csrf", () => {});
  await page.goto("/characters/new");
  await expect(page.getByText("Preparing secure controls…")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save", exact: true }).first(),
  ).toBeDisabled();
  // Both the provider and the sidebar mutation feedback report this failure.
  await expect(page.getByRole("alert").first()).toContainText(
    "The backend is unavailable.",
    { timeout: 15000 },
  );
  await page.unroute("**/auth/csrf");
  await page
    .getByRole("button", { name: "Reload to restore secure controls" })
    .click();
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeEnabled();
  await expect(page.getByRole("alert")).toHaveCount(0);
});
test("development SSR login, hydration, refresh and logout leave controls usable", async ({
  page,
}) => {
  await page.request.post("http://127.0.0.1:4199/__reset");
  await page.goto("/login");
  // SSR renders the fields before hydration attaches their controlled handlers.
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeEnabled();
  await page.getByLabel("Email", { exact: true }).fill("member@example.test");
  await page.getByLabel("Password", { exact: true }).fill("fixture-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL("/characters");
  for (const refresh of [false, true]) {
    if (refresh) await page.reload();
    await expect(
      page.getByRole("heading", { name: "Character Library", exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("navigation")
        .getByRole("link", { name: "Create Character", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Log out", exact: true }).first(),
    ).toBeEnabled();
  }
  await page
    .getByRole("button", { name: "Log out", exact: true })
    .first()
    .click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole("heading", { name: "Character Library" }),
  ).toHaveCount(0);
  await page.getByLabel("Email", { exact: true }).fill("member@example.test");
  await page.getByLabel("Password", { exact: true }).fill("fixture-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL("/characters");
  await expect(
    page.getByRole("heading", { name: "Character Library", exact: true }),
  ).toBeVisible();
});
