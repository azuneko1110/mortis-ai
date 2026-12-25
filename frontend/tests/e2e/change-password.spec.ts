import { test, expect } from "@playwright/test";
import { authenticate } from "./fixtures";

const api = "http://127.0.0.1:4199";
test.beforeEach(async ({ page }) => {
  await page.request.post(`${api}/__reset`);
  await authenticate(page);
  await page.goto("/settings");
});

test("changing the password validates input, then signs out", async ({
  page,
}) => {
  const current = page.getByLabel("Current password", { exact: true });
  const next = page.getByLabel("New password", { exact: true });
  const confirm = page.getByLabel("Confirm new password", { exact: true });
  const save = page.getByRole("button", { name: "Change password" });
  const alert = page.getByRole("alert");
  await expect(save).toBeEnabled();

  await current.fill("wrong-password");
  await next.fill("too short");
  await confirm.fill("too short");
  await save.click();
  await expect(alert).toContainText("Use 15 to 1024 characters");
  await expect(next).toBeFocused();

  await next.fill("replacement-passphrase");
  await save.click();
  await expect(alert).toContainText("do not match");
  await expect(confirm).toBeFocused();

  await confirm.fill("replacement-passphrase");
  await save.click();
  await expect(alert).toContainText("current password is incorrect");
  await expect(current).toBeFocused();

  await current.fill("fixture-password");
  await save.click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.request.get("/auth/me")).status()).toBe(401);
});
