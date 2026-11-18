import { test, expect } from "@playwright/test";
// Infrastructure readiness only; no security E2E suite or real provider calls.
test("isolated SSR and same-origin auth resources are ready", async ({
  page,
  request,
}) => {
  const response = await page.goto("/login");
  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { name: "Welcome back", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeEnabled();
  const csrf = await request.get("/auth/csrf");
  expect(csrf.status()).toBe(200);
  expect(csrf.headers()["cache-control"]).toContain("no-store");
  const contract = await csrf.json();
  expect(typeof contract.token).toBe("string");
  expect(contract.headerName).toBe("X-CSRF-TOKEN");
});
