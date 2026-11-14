import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/fullstack",
  workers: 1,
  retries: 0,
  timeout: 60_000,
  use: {
    baseURL: "http://127.0.0.1:4174",
    ...devices["Desktop Chrome"],
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "node tests/support/openai.mjs",
      url: "http://127.0.0.1:4198",
      reuseExistingServer: false,
    },
    {
      command: "node tests/support/fullstack.mjs",
      gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
      url: "http://127.0.0.1:8089/api/v1/characters",
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      command: "pnpm build && pnpm start",
      url: "http://127.0.0.1:4174",
      env: {
        HOST: "127.0.0.1",
        PORT: "4174",
        NODE_ENV: "production",
        BACKEND_API_URL: "http://127.0.0.1:8089",
      },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
