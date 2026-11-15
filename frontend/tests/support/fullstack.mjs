// Owns a disposable PostgreSQL container and Spring Boot process. No .env is read.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
const backendDir = fileURLToPath(new URL("../../../backend/", import.meta.url));
const portraitDirectory = mkdtempSync(join(tmpdir(), "mortis-portraits-e2e-"));
const name = `mortis-e2e-${randomUUID()}`;
const password = randomUUID();
const provider = process.env.E2E_LLM_PROVIDER ?? "openai";
let backend,
  owned = false,
  stopping = false;
function cleanup(code = 0) {
  if (stopping) return;
  stopping = true;
  backend?.kill("SIGTERM");
  if (owned) spawnSync("docker", ["rm", "-f", name], { stdio: "ignore" });
  rmSync(portraitDirectory, { recursive: true, force: true });
  process.exit(code);
}
process.on("SIGTERM", () => cleanup());
process.on("SIGINT", () => cleanup());
async function command(program, args, options = {}) {
  await new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: "inherit", ...options });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${program} exited ${code}`)),
    );
  });
}
try {
  await command("./mvnw", ["-B", "-ntp", "package", "-DskipTests"], {
    cwd: backendDir,
  });
  owned = true;
  await command("docker", [
    "run",
    "-d",
    "--name",
    name,
    "-e",
    "POSTGRES_DB=mortis_e2e",
    "-e",
    "POSTGRES_USER=mortis_e2e",
    "-e",
    `POSTGRES_PASSWORD=${password}`,
    "-p",
    "127.0.0.1::5432",
    "--health-cmd",
    "pg_isready -U mortis_e2e -d mortis_e2e",
    "--health-interval",
    "1s",
    "--health-retries",
    "30",
    "pgvector/pgvector:0.8.7-pg17-trixie",
  ]);
  for (let attempt = 0; attempt < 150; attempt++) {
    const result = spawnSync(
      "docker",
      ["inspect", "-f", "{{.State.Health.Status}}", name],
      { encoding: "utf8" },
    );
    if (result.stdout.trim() === "healthy") break;
    if (attempt === 149)
      throw new Error("Disposable PostgreSQL did not become healthy");
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const published = spawnSync("docker", ["port", name, "5432/tcp"], {
    encoding: "utf8",
  });
  const databasePort = published.stdout.trim().split(":").at(-1);
  if (published.status !== 0 || !/^\d+$/.test(databasePort ?? ""))
    throw new Error("Cannot find disposable PostgreSQL port");
  backend = spawn(
    "java",
    ["-jar", "target/mortis-ai-backend-0.0.1-SNAPSHOT.jar"],
    {
      cwd: backendDir,
      stdio: "inherit",
      env: {
        ...process.env,
        DB_HOST: "127.0.0.1",
        DB_PORT: databasePort,
        DB_NAME: "mortis_e2e",
        DB_USER: "mortis_e2e",
        DB_PASSWORD: password,
        PORTRAIT_STORAGE_DIR: portraitDirectory,
        APP_HOST: "127.0.0.1",
        APP_PORT: "8089",
        SUMMARY_RECENT_TURNS: "2",
        SUMMARY_MIN_TURNS: "2",
        MEMORY_SEMANTIC_ENABLED: "true",
        MEMORY_LLM_MIN_TURNS: "1",
        EMBEDDING_PROVIDER: "openai",
        EMBEDDING_API_KEY: "embedding-fixture-key",
        EMBEDDING_MODEL: "text-embedding-3-small",
        EMBEDDING_DIMENSIONS: "3",
        EMBEDDING_BASE_URL: "http://127.0.0.1:4198/v1",
        EMBEDDING_TIMEOUT_SECONDS: "2",
        LLM_PROVIDER: provider,
        OPENAI_API_KEY: provider === "openai" ? "test-fixture-key" : "",
        OPENAI_MODEL: "gpt-4.1-mini",
        XAI_API_KEY: provider === "xai" ? "xai-fixture-key" : "",
        XAI_MODEL: "grok-4.7",
        XAI_BASE_URL: "http://127.0.0.1:4198/v1",
        XAI_TIMEOUT_SECONDS: "10",
        OPENAI_BASE_URL: "http://127.0.0.1:4198/v1",
        OPENAI_TIMEOUT_SECONDS: "10",
      },
    },
  );
  backend.on("error", (error) => {
    console.error(error.message);
    cleanup(1);
  });
  backend.on("exit", (code) => {
    if (!stopping) cleanup(code || 1);
  });
} catch (error) {
  console.error(error.message);
  cleanup(1);
}
