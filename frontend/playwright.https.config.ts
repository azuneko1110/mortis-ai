import { defineConfig, devices } from "@playwright/test";
import { dirname, join } from "node:path";

const origin = process.env.MORTIS_HTTPS_ORIGIN;
const pin = process.env.MORTIS_HTTPS_CA_SPKI;
if (
  process.env.MORTIS_HTTPS_DISPOSABLE !== "1" ||
  !origin ||
  !/^https:\/\/localhost:\d{5}$/.test(origin) ||
  !pin ||
  !/^[A-Za-z0-9+/]{43}=$/.test(pin) ||
  !process.env.NODE_EXTRA_CA_CERTS ||
  !process.env.MORTIS_HTTPS_RESULTS
)
  throw new Error("Launch through the guarded deploy/tests/https.py harness");

export default defineConfig({
  testDir: "./tests/fullstack",
  testMatch: "*.spec.ts",
  workers: 1,
  retries: 0,
  timeout: 90_000,
  forbidOnly: true,
  outputDir: join(dirname(process.env.MORTIS_HTTPS_RESULTS), "browser-results"),
  reporter: [["json", { outputFile: process.env.MORTIS_HTTPS_RESULTS }]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: origin,
    locale: "en-US",
    trace: "off",
    screenshot: "off",
    video: "off",
    ignoreHTTPSErrors: false,
    launchOptions: {
      // Per-run CA pin only; never disable certificate checks globally or alter OS trust.
      args: [`--ignore-certificate-errors-spki-list=${pin}`],
    },
  },
});
