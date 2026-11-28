import {
  openGeneric,
  openCharacter,
  chatTest as test,
  expect,
  input,
  finishReply,
  setLanguage,
} from "./fixtures";
import type { Page } from "@playwright/test";
const fixture = "http://127.0.0.1:4199";
const logout = (page: Page) =>
  page.getByRole("button", { name: "Log out", exact: true });
async function login(page: Page, email = "member@example.test") {
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeEnabled();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill("fixture-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await expect(logout(page)).toBeEnabled();
}
test("logout requires 204, deletes the session cookie and removes private UI", async ({
  page,
  context,
}) => {
  const before = (await context.cookies()).find(
    (cookie) => cookie.name === "MORTIS_SESSION",
  )!.value;
  await input(page).fill("Private draft that must be discarded");
  const response = page.waitForResponse((response) =>
    response.url().endsWith("/auth/logout"),
  );
  await logout(page).click();
  const result = await response;
  expect(result.status()).toBe(204);
  expect((await result.allHeaders())["set-cookie"]).toContain("Max-Age=0");
  await expect(page).toHaveURL("http://127.0.0.1:4173/login");
  await expect(page.getByText("Fixture Member")).toHaveCount(0);
  await expect(page.locator("#chat-message")).toHaveCount(0);
  expect(
    (await context.cookies()).find((cookie) => cookie.name === "MORTIS_SESSION")
      ?.value,
  ).not.toBe(before);
  expect((await page.request.get("/auth/me")).status()).toBe(401);
});
test("logout loading is accessible and duplicate requests are prevented", async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  await page.route("**/auth/logout", async (route) => {
    calls++;
    await gate;
    await route.continue();
  });
  await logout(page).focus();
  await page.keyboard.press("Enter");
  const pending = page.getByRole("button", {
    name: "Logging out…",
    exact: true,
  });
  await expect(pending).toBeDisabled();
  await expect(pending).toHaveAttribute("aria-busy", "true");
  await pending.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  expect(calls).toBe(1);
  release();
  await expect(page).toHaveURL(/\/login$/);
  expect(calls).toBe(1);
});
for (const mode of ["network", "backend"] as const) {
  test(`logout ${mode} failure leaves the account active and allows explicit retry`, async ({
    page,
  }) => {
    if (mode === "network")
      await page.route("**/auth/logout", (route) =>
        route.abort("connectionfailed"),
      );
    else
      await page.request.post(`${fixture}/__fault`, {
        data: { path: "/api/auth/logout", method: "POST", status: 503 },
      });
    await logout(page).click();
    await expect(
      page
        .getByText(
          "Unable to confirm logout. Your session may still be active. Please try again.",
        )
        .first(),
    ).toBeVisible();
    await expect(logout(page)).toBeEnabled();
    expect((await page.request.get("/auth/me")).status()).toBe(200);
    await expect(page.getByLabel("Signed-in account").first()).toContainText(
      "Fixture Member",
    );
    if (mode === "network") await page.unroute("**/auth/logout");
    await logout(page).click();
    await expect(page).toHaveURL(/\/login$/);
  });
}
test("invalid CSRF is a failed logout and requires explicit initialization after reload", async ({
  page,
}) => {
  await page.request.post(`${fixture}/__fault`, {
    data: {
      path: "/api/auth/logout",
      method: "POST",
      status: 403,
      code: "csrf_invalid",
    },
  });
  await logout(page).click();
  await expect(
    page
      .getByText(
        "Logout was not completed. Reload the page to refresh the security token, then try again.",
      )
      .first(),
  ).toBeVisible();
  await expect(logout(page)).toBeDisabled();
  expect((await page.request.get("/auth/me")).status()).toBe(200);
  await page.reload();
  await expect(logout(page)).toBeEnabled();
  await logout(page).click();
  await expect(page).toHaveURL(/\/login$/);
});
test("logout 401 alone does not falsely report logout or clear a still-active account", async ({
  page,
}) => {
  await page.request.post(`${fixture}/__fault`, {
    data: {
      path: "/api/auth/logout",
      method: "POST",
      status: 401,
      code: "unauthenticated",
    },
  });
  await logout(page).click();
  await expect(
    page.getByText("Logout was not confirmed. Please try again.").first(),
  ).toBeVisible();
  await expect(logout(page)).toBeEnabled();
  expect((await page.request.get("/auth/me")).status()).toBe(200);
});
test("independently confirmed expiration clears UI even when logout fails", async ({
  page,
}) => {
  await input(page).fill("Expired private draft");
  await page.request.post(`${fixture}/__auth/revoke`, {
    data: { reason: "expired" },
  });
  await logout(page).click();
  await expect(page).toHaveURL(/\/login\?returnTo=%2F%3Fconversation/);
  await expect(page.getByText("Fixture Member")).toHaveCount(0);
  await login(page);
  await expect(input(page)).toHaveValue("");
});
test("logout cancels pending protected UI work without a stale navigation", async ({
  page,
}) => {
  await openCharacter(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requested = false;
  await page.route("**/resources/mutations", async (route) => {
    requested = true;
    await gate;
    await route.continue().catch(() => {});
  });
  await page.getByRole("button", { name: "Start Chat", exact: true }).click();
  await expect.poll(() => requested).toBe(true);
  await logout(page).click();
  await expect(page).toHaveURL(/\/login$/);
  release();
  await expect(
    page.getByRole("heading", { name: "Welcome back", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Fixture Member")).toHaveCount(0);
});
test("account switching clears chat drafts and private character form state", async ({
  page,
}) => {
  await input(page).fill("Member private draft");
  await logout(page).click();
  await login(page, "friend@example.test");
  await expect(page.getByLabel("Signed-in account").first()).toContainText(
    "Fixture Friend",
  );
  await expect(input(page)).toHaveCount(0);
  await page.goto("/characters/new");
  await page
    .locator('input[name="name"]')
    .fill("Friend private character draft");
  await logout(page).click();
  await login(page);
  await page.goto("/characters/new");
  await expect(page.locator('input[name="name"]')).toHaveValue("");
  await expect(page.getByLabel("Signed-in account").first()).toContainText(
    "Fixture Member",
  );
});
test("logout discards retry/message client caches without deleting confirmed history", async ({
  page,
}) => {
  await page.request.post(`${fixture}/__fault`, {
    data: { method: "POST", path: "/messages", role: "ASSISTANT", status: 500 },
  });
  await input(page).fill("Confirmed fixture history");
  await input(page).press("Enter");
  await finishReply(page);
  await expect(
    page.getByRole("button", { name: "Retry response", exact: true }),
  ).toBeVisible();
  const previous = new URL(page.url()).pathname + new URL(page.url()).search;
  await input(page).fill("Private retry draft");
  await logout(page).click();
  await login(page);
  await page.goto(previous);
  await expect(
    page.getByRole("article", { name: "Your message", exact: true }),
  ).toContainText("Confirmed fixture history");
  await expect(
    page.getByRole("button", { name: "Retry response", exact: true }),
  ).toHaveCount(0);
  await expect(input(page)).toHaveValue("");
});
test("back navigation after logout cannot restore protected page state", async ({
  page,
}) => {
  await page.goto("/settings");
  await openGeneric(page);
  await input(page).fill("Do not restore this draft");
  await logout(page).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  await expect(page.getByText("Fixture Member")).toHaveCount(0);
  await expect(page.locator("#chat-message")).toHaveCount(0);
});
test("mobile Chinese logout preserves the sidebar design and accessible label", async ({
  page,
}) => {
  // Switch through Settings rather than writing the language cookie directly: after
  // hydration the app persists its own preference cookie (AUTO here), which on a slow
  // runner can land after an externally added cookie and silently revert it.
  await setLanguage(page, "zh-CN");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByRole("button", { name: "打开导航", exact: true }).click();
  const action = page.getByRole("button", { name: "退出登录", exact: true });
  await expect(action).toBeInViewport();
  await expect(action).toBeEnabled();
  await action.click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole("heading", { name: "欢迎回来", exact: true }),
  ).toBeVisible();
});
