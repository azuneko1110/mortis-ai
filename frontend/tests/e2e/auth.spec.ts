import { test, expect, type Page, type Locator } from "@playwright/test";
import { authenticate } from "./fixtures";
const fixture = "http://127.0.0.1:4199";
test.beforeEach(async ({ page }) => {
  await page.request.post(`${fixture}/__reset`);
});
async function fill(page: Page, password = "fixture-password") {
  await expect(page.locator('button[type="submit"]')).toBeEnabled();
  await page.locator('input[name="email"]').fill("member@example.test");
  await page.locator('input[name="password"]').fill(password);
}
async function expectVisibleFocus(control: Locator) {
  await expect(control).toBeFocused();
  expect(
    await control.evaluate((el) => {
      const style = getComputedStyle(el);
      return (
        (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) ||
        style.boxShadow !== "none"
      );
    }),
  ).toBe(true);
}
for (const [locale, heading, login, email, password, show, hide] of [
  [
    "en-US",
    "Welcome back",
    "Sign in",
    "Email",
    "Password",
    "Show password",
    "Hide password",
  ],
  ["zh-CN", "欢迎回来", "登录", "电子邮箱", "密码", "显示密码", "隐藏密码"],
]) {
  test.describe(locale, () => {
    test.use({ locale });
    test("SSR login is localized, labeled and keyboard accessible on mobile and desktop", async ({
      page,
    }) => {
      const response = await page.goto("/login");
      expect(await response!.text()).toContain(heading);
      await expect(page.getByRole("heading", { name: heading })).toBeVisible();
      await expect(
        page.getByText(
          locale === "zh-CN" ? "继续你的故事。" : "Continue your story.",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(page.getByLabel(email, { exact: true })).toHaveAttribute(
        "autocomplete",
        "username",
      );
      await expect(page.getByLabel(password, { exact: true })).toHaveAttribute(
        "autocomplete",
        "current-password",
      );
      const emailField = page.getByLabel(email, { exact: true });
      const passwordField = page.getByLabel(password, { exact: true });
      const submit = page.getByRole("button", { name: login, exact: true });
      await page.keyboard.press("Tab");
      await expect(emailField).toBeFocused();
      await emailField.fill("member@example.test");
      await passwordField.fill("private fixture");
      await page.keyboard.press("Tab");
      const toggle = page.getByRole("button", { name: show, exact: true });
      await expect(toggle).toBeFocused();
      await expectVisibleFocus(toggle);
      await toggle.press("Space");
      await expect(passwordField).toHaveAttribute("type", "text");
      await expect(
        page.getByRole("button", { name: hide, exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(passwordField).toHaveValue("private fixture");
      await page.keyboard.press("Space");
      await expect(passwordField).toHaveAttribute("type", "password");
      await expect(passwordField).toHaveValue("private fixture");
      await expect(emailField).toHaveValue("member@example.test");
      await page.keyboard.press("Tab");
      await expect(submit).toBeFocused();
      await expectVisibleFocus(submit);
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        for (const [width, height] of [
          [1280, 900],
          [320, 844],
        ]) {
          await page.setViewportSize({ width, height });
          for (const field of [emailField, passwordField, submit]) {
            await field.focus();
            await expect(field).toBeInViewport();
            await expectVisibleFocus(field);
          }
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBe(true);
        }
        await page.setViewportSize({ width: 320, height: 350 });
        await passwordField.focus();
        await submit.scrollIntoViewIfNeeded();
        await expect(submit).toBeInViewport();
        await emailField.scrollIntoViewIfNeeded();
        await expect(emailField).toBeInViewport();
        await expect(emailField).toHaveValue("member@example.test");
        await expect(passwordField).toHaveValue("private fixture");
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
      }
    });
  });
}
test("deep link redirects, valid login rotates session and refresh survives SSR", async ({
  page,
  context,
}) => {
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fsettings$/);
  await fill(page);
  const before = (await context.cookies()).find(
    (c) => c.name === "MORTIS_SESSION",
  )?.value;
  expect(before).toBeTruthy();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  const after = (await context.cookies()).find(
    (c) => c.name === "MORTIS_SESSION",
  );
  expect(after?.value).not.toBe(before);
  expect(after?.httpOnly).toBe(true);
  await expect(page.getByLabel("Signed-in account").first()).toContainText(
    "Fixture Member",
  );
  await page.reload();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByLabel("Signed-in account").first()).toContainText(
    "Fixture Member",
  );
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((key) =>
        /auth|session|csrf|password|jwt/i.test(key),
      ),
    ),
  ).toEqual([]);
});
test("invalid credentials clear password and show a focused accessible error", async ({
  page,
}) => {
  await page.goto("/login");
  await fill(page, "wrong-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "The email or password is incorrect.",
  );
  await expect(page.getByRole("alert")).toBeFocused();
  await expect(page.locator('input[name="password"]')).toHaveValue("");
  await expect(page).toHaveURL(/\/login$/);
});
test("rate limiting is localized and a failed login is not retried", async ({
  page,
}) => {
  await page.goto("/login");
  await fill(page);
  await page.request.post(`${fixture}/__fault`, {
    data: {
      path: "/api/auth/login",
      method: "POST",
      status: 429,
      code: "login_rate_limited",
    },
  });
  let calls = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/auth/login")) calls++;
  });
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Too many sign-in attempts.",
  );
  expect(calls).toBe(1);
});
test("duplicate submits stay disabled until the successful document navigation", async ({
  page,
}) => {
  await page.goto("/login?returnTo=%2Fsettings");
  await fill(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  await page.route("**/auth/login", async (route) => {
    calls++;
    await gate;
    await route.continue();
  });
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Signing in…", exact: true }),
  ).toBeDisabled();
  await expect(page.getByLabel("Email", { exact: true })).toBeDisabled();
  await expect(page.getByLabel("Password", { exact: true })).toBeDisabled();
  await page
    .locator("form")
    .evaluate((form: HTMLFormElement) => form.requestSubmit());
  release();
  await expect(page).toHaveURL(/\/settings$/);
  expect(calls).toBe(1);
});
test("backend unavailable is shown on login and SSR guards without a redirect loop", async ({
  page,
}) => {
  await page.request.post(`${fixture}/__fault`, {
    data: { path: "/api/auth/csrf", method: "GET", status: 503 },
  });
  await page.goto("/login");
  await expect(page.getByRole("alert")).toContainText("Unable to connect");
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeDisabled();
  await authenticate(page);
  await page.request.post(`${fixture}/__fault`, {
    data: { path: "/api/auth/me", method: "GET", status: 503 },
  });
  const response = await page.goto("/settings");
  expect(response!.status()).toBe(503);
  await expect(page).toHaveURL(/\/settings$/);
  await expect(
    page.getByText("Unable to connect to Mortis AI. Please try again later."),
  ).toBeVisible();
});
test("login without a destination opens the character library", async ({
  page,
}) => {
  await page.goto("/login");
  await fill(page);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL("/characters");
});
test("external returnTo cannot redirect away after login", async ({ page }) => {
  await page.goto("/login?returnTo=%2F%2Fevil.example%2Fsteal");
  await fill(page);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL("http://127.0.0.1:4173/characters");
});
for (const reason of ["expired", "disabled"]) {
  test(`${reason} session discards protected layout on refresh`, async ({
    page,
  }) => {
    await authenticate(page);
    await page.goto("/settings");
    await expect(page.getByLabel("Signed-in account").first()).toContainText(
      "Fixture Member",
    );
    await page.request.post(`${fixture}/__auth/revoke`, { data: { reason } });
    await page.reload();
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fsettings$/);
    await expect(
      page.getByRole("heading", { name: "Welcome back", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Fixture Member")).toHaveCount(0);
  });
}
test("each page deep link redirects independently before exposing protected content", async ({
  page,
}) => {
  const id = "12345678-1234-1234-1234-123456789012";
  for (const path of [
    `/?conversation=${id}`,
    "/settings",
    "/characters",
    "/characters/new",
    "/import",
    `/characters/${id}`,
    `/characters/${id}/edit`,
    `/characters/${id}/lore`,
    `/characters/${id}/memories`,
    `/characters/${id}/state`,
    `/conversations/${id}/summary`,
  ]) {
    const response = await page.request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(302);
    expect(
      new URL(response.headers().location, "http://127.0.0.1:4173").pathname,
    ).toBe("/login");
    expect(await response.text()).not.toContain("Fixture Member");
  }
});

test("child-only data requests enforce their own guard and preserve deletion cookies", async ({
  page,
}) => {
  const id = "12345678-1234-1234-1234-123456789012";
  for (const [path, route] of [
    [`/characters/${id}/memories`, "character-memories"],
    [`/characters/${id}/lore`, "character-lore"],
    ["/settings", "settings"],
  ]) {
    const response = await page.request.get(
      `${path}.data?_routes=${encodeURIComponent(`routes/${route}`)}`,
      { maxRedirects: 0 },
    );
    // React Router single-fetch redirects use 202 and encode the redirect payload.
    expect(response.status()).toBe(202);
    const body = await response.text();
    expect(body).toContain("SingleFetchRedirect");
    expect(body).toContain("/login?returnTo=");
    expect(body).not.toContain("Fixture Member");
    expect(response.headers()["set-cookie"]).toContain("Max-Age=0");
  }
});
