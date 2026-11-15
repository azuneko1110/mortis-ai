import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://127.0.0.1:4173";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    locale: "en-US",
    colorScheme: process.env.E2E_COLOR_SCHEME === "dark" ? "dark" : "light",
    headless: true,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node tests/support/backend.mjs",
      url: "http://127.0.0.1:4199/api/v1/characters",
      reuseExistingServer: false,
    },
    {
      command: "pnpm build && pnpm start",
      url: baseURL,
      env: {
        HOST: "127.0.0.1",
        PORT: "4173",
        NODE_ENV: "production",
        BACKEND_API_URL: "http://127.0.0.1:4199",
      },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
