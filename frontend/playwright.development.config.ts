import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/development",
  workers: 1,
  retries: 0,
  timeout: 30000,
  use: {
    baseURL: "http://127.0.0.1:54176",
    ...devices["Desktop Chrome"],
    trace: "off",
    screenshot: "off",
  },
  webServer: [
    {
      command: "node tests/support/backend.mjs",
      url: "http://127.0.0.1:4199/api/v1/characters",
      reuseExistingServer: false,
    },
    {
      command: "pnpm dev --host 127.0.0.1 --port 54176 --strictPort",
      url: "http://127.0.0.1:54176/login",
      reuseExistingServer: false,
      timeout: 120000,
      env: {
        NODE_ENV: "development",
        MORTIS_FULLSTACK_DISPOSABLE: "1",
        BACKEND_API_URL: "http://127.0.0.1:4199",
      },
    },
  ],
});
