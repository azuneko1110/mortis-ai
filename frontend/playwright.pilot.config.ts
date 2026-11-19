import { defineConfig } from "@playwright/test";
import fullstack from "./playwright.fullstack.config";
const server = fullstack.webServer;
if (!server || Array.isArray(server))
  throw new Error("Expected isolated full-stack server");
export default defineConfig({
  ...fullstack,
  testMatch: "pilot-event.pilot.ts",
  webServer: {
    ...server,
    env: { ...server.env, MORTIS_FULLSTACK_PILOT_EVENT: "1" },
  },
});
