import { defineConfig } from "@playwright/test";
import base from "./playwright.fullstack.config";

// Reuse the same UI/SSE workflows; only backend/provider fixture configuration changes.
export default defineConfig({
  ...base,
  webServer: (Array.isArray(base.webServer) ? base.webServer : []).map(
    (server) => ({
      ...server,
      env: { ...server.env, E2E_LLM_PROVIDER: "xai", FAKE_LLM_PROVIDER: "xai" },
    }),
  ),
});
