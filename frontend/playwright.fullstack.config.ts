import { defineConfig, devices } from "@playwright/test";
const frontendPort = process.env.MORTIS_FULLSTACK_FRONTEND_PORT ?? "54174";
const readyPort = process.env.MORTIS_FULLSTACK_READY_PORT ?? "54175";
export default defineConfig({
  testDir: "./tests/fullstack",
  // Step 8A prepares infrastructure only. Feature/security suites need Step 8B fixtures.
  testMatch: "infrastructure.spec.ts",
  workers: 1,
  retries: 0,
  timeout: 60_000,
  use: {
    baseURL: `http://127.0.0.1:${frontendPort}`,
    ...devices["Desktop Chrome"],
    trace: "off",
    screenshot: "off",
  },
  webServer: {
    command: "node tests/support/fullstack.mjs --serve",
    env: {
      MORTIS_FULLSTACK_DISPOSABLE: "1",
      MORTIS_FULLSTACK_FIXTURE_USERS: "jdbc",
    },
    gracefulShutdown: { signal: "SIGTERM", timeout: 15_000 },
    url: `http://127.0.0.1:${readyPort}/ready`,
    reuseExistingServer: false,
    timeout: 360_000,
  },
});
