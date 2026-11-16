import { defineConfig } from "@playwright/test";
import base from "./playwright.fullstack.config";
const servers = Array.isArray(base.webServer)
  ? base.webServer
  : base.webServer
    ? [base.webServer]
    : [];
// Same isolated feature/security suite, with the local xAI-compatible fixture.
export default defineConfig({
  ...base,
  webServer: servers.map((server) => ({
    ...server,
    env: { ...server.env, MORTIS_FULLSTACK_LLM_PROVIDER: "xai" },
  })),
});
