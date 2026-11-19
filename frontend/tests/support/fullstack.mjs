import { verifyAccounts, waitForReady } from "./fullstack-readiness.mjs";
// Disposable-only orchestrator. Never reads .env or invokes Docker Compose.
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  lstatSync,
  rmSync,
  chmodSync,
  copyFileSync,
  readdirSync,
  openSync,
  closeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer as httpServer } from "node:http";
import { createServer as netServer } from "node:net";
import {
  createPlan,
  validateEnvironment,
  dockerEndpoint,
  containerArgs,
  verifyContainer,
  verifyTarget,
  verifyDatabase,
  cleanupArgs,
  cleanToolEnvironment,
  installationSteps,
  installationArgs,
} from "./fullstack-isolation.mjs";
import { backendEnvironment } from "./fullstack-isolation.mjs";
const frontend = fileURLToPath(new URL("../../", import.meta.url));
const backend = fileURLToPath(new URL("../../../backend/", import.meta.url));
const mode = process.argv[2];
if (
  !["--check", "--smoke", "--serve"].includes(mode) ||
  process.argv.length !== 3
)
  throw new Error(
    "Use --check, --smoke, or --serve; unsafe/custom database targets are not supported.",
  );
const plan = createPlan(process.env);
validateEnvironment(process.env);
if (mode === "--check") {
  console.log(
    "Generated isolated plan: PostgreSQL 17, unique identity/database, tmpfs only, loopback ports. No services started. Live provenance must still be verified.",
  );
} else {
  try {
    await main();
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Isolated setup failed.",
    );
    console.error(
      "No full-stack success is implied. Developer database configuration was not used.",
    );
    process.exitCode = 1;
  }
}
async function main() {
  const toolEnv = {
    ...cleanToolEnvironment(process.env),
    MAVEN_SKIP_RC: "true",
  };
  const directory = mkdtempSync(join(tmpdir(), `mortis-fullstack-${plan.id}-`));
  chmodSync(directory, 0o700);
  const marker = join(directory, "owner.json");
  writeFileSync(marker, JSON.stringify({ run: plan.id }), { mode: 0o600 });
  const children = new Set();
  let stage = "preflight";
  let id,
    engine,
    jdbc,
    closing = false,
    readyServer,
    shutdownTask;
  const controlKey = randomBytes(32).toString("hex");
  const password = randomBytes(32).toString("hex");
  const pilotCharacter =
    process.env.MORTIS_FULLSTACK_PILOT_EVENT === "1"
      ? plan.id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5")
      : null;
  const accounts = [
    {
      email: "fullstack-a@example.test",
      name: "Fullstack A",
      password: randomBytes(32).toString("base64url"),
    },
    {
      email: "fullstack-b@example.test",
      name: "Fullstack B",
      password: randomBytes(32).toString("base64url"),
    },
  ];
  const pool = Array.from({ length: 80 }, (_, index) =>
    ["a", "b"].map((role) => ({
      email: `fullstack-${role}-${index}@example.test`,
      name: `Fullstack ${role.toUpperCase()} ${index}`,
      password: randomBytes(32).toString("base64url"),
    })),
  );
  const log = (name) => join(directory, `${name}.log`);
  async function command(
    program,
    args,
    {
      env = toolEnv,
      cwd = directory,
      input,
      output,
      duringCleanup = false,
    } = {},
  ) {
    if (closing && !duringCleanup) throw new Error("Harness is stopping.");
    return await new Promise((done, fail) => {
      const child = spawn(program, args, {
        cwd,
        env,
        timeout: 180000,
        stdio: ["pipe", "pipe", "pipe"],
      });
      children.add(child);
      const buffers = [];
      const errors = [];
      child.stdout.on("data", (chunk) => buffers.push(chunk));
      child.stderr.on("data", (chunk) => errors.push(chunk));
      child.on("error", () => {
        children.delete(child);
        fail(new Error("Isolated child process could not start."));
      });
      child.on("close", (code) => {
        children.delete(child);
        if (output || code !== 0)
          writeFileSync(
            output ?? log("failed-child"),
            Buffer.concat([...buffers, ...errors]),
            {
              mode: 0o600,
            },
          );
        if (code === 0) done(Buffer.concat(buffers).toString("utf8").trim());
        else
          fail(
            new Error(
              `Isolated step failed: ${basename(output ?? program)}. Child logs were not printed.`,
            ),
          );
      });
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    });
  }
  const docker = (args, options) =>
    command(
      "docker",
      [...(engine ? ["--host", engine] : []), ...args],
      options,
    );
  const inspect = async (duringCleanup = false) =>
    JSON.parse(await docker(["inspect", id], { duringCleanup }))[0];
  const sql = (query) =>
    docker([
      "exec",
      id,
      "psql",
      "--no-psqlrc",
      "-h",
      "/var/run/postgresql",
      "-U",
      plan.user,
      "-d",
      plan.database,
      "-v",
      "ON_ERROR_STOP=1",
      "-Atc",
      query,
    ]);
  const databaseProof = async () => {
    verifyTarget(plan, await inspect(), id, jdbc);
    verifyDatabase(
      plan,
      await sql(
        "SELECT current_database(),current_user,current_setting('server_version_num'),COALESCE(shobj_description(oid,'pg_database'),'') FROM pg_database WHERE datname=current_database()",
      ),
    );
  };
  const shutdown = () =>
    (shutdownTask ??= (async () => {
      closing = true;
      readyServer?.close();
      for (const child of children)
        if (child.exitCode === null && child.signalCode === null)
          child.kill("SIGTERM");
      await new Promise((done) => setTimeout(done, 1000));
      for (const child of children)
        if (child.exitCode === null && child.signalCode === null)
          child.kill("SIGKILL");
      let safe = true;
      if (id && engine) {
        try {
          await docker(cleanupArgs(plan, await inspect(true), id), {
            duringCleanup: true,
          });
        } catch {
          safe = false;
          process.exitCode = 1;
          console.error(
            "Cleanup refused an unverified container; no volume deletion was attempted.",
          );
        }
      }
      if (safe) {
        const info = lstatSync(directory);
        if (
          !info.isDirectory() ||
          info.isSymbolicLink() ||
          info.uid !== process.getuid() ||
          JSON.parse(readFileSync(marker)).run !== plan.id
        )
          throw new Error("Refusing unknown temporary directory cleanup.");
        rmSync(directory, { recursive: true });
      }
    })());
  const signals = new Promise((done) => {
    const stop = () => {
      done();
      void shutdown().then(() => {
        process.exitCode ??= 0;
      });
    };
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
  });
  async function background(program, args, env, cwd, name) {
    if (closing) throw new Error("Harness is stopping.");
    const fd = openSync(log(name), "w", 0o600);
    const child = spawn(program, args, { env, cwd, stdio: ["ignore", fd, fd] });
    closeSync(fd);
    children.add(child);
    child.on("error", () => {});
    child.on("close", () => children.delete(child));
    return child;
  }
  try {
    for (const port of Object.values(plan.ports)) await freePort(port);
    const version = await command(
      resolve(toolEnv.JAVA_HOME ?? "", "bin/java"),
      ["--version"],
    );
    if (!/\b25[.\s]/.test(version))
      throw new Error("Java 25 and explicit JAVA_HOME are required.");
    stage = "local Docker context";
    const context = await docker(["context", "show"]);
    engine = dockerEndpoint(
      JSON.parse(await docker(["context", "inspect", context]))[0],
    );
    const envFile = join(directory, "postgres.env");
    writeFileSync(
      envFile,
      `POSTGRES_DB=${plan.database}\nPOSTGRES_USER=${plan.user}\nPOSTGRES_PASSWORD=${password}\n`,
      { mode: 0o600 },
    );
    stage = "fresh container inspection";
    id = await docker(containerArgs(plan, envFile));
    verifyContainer(plan, await inspect(), id, false);
    stage = "fresh container start";
    await docker(["start", id], { output: log("docker-start") });
    const port = verifyContainer(plan, await inspect(), id);
    jdbc = `jdbc:postgresql://127.0.0.1:${port}/${plan.database}`;
    const pgDeadline = Date.now() + 45000;
    for (;;) {
      try {
        await docker([
          "exec",
          id,
          "pg_isready",
          "-h",
          "127.0.0.1",
          "-U",
          plan.user,
          "-d",
          plan.database,
        ]);
        break;
      } catch {
        if (Date.now() > pgDeadline)
          throw new Error("Disposable PostgreSQL readiness failed.");
        await new Promise((done) => setTimeout(done, 250));
      }
    }
    stage = "PostgreSQL identity and empty schema";
    verifyDatabase(
      plan,
      await sql(
        "SELECT current_database(),current_user,current_setting('server_version_num'),''",
      ),
      false,
    );
    if (
      (await sql(
        "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'",
      )) !== "0"
    )
      throw new Error("Refusing a nonempty pre-installation database.");
    stage = "database marker";
    await sql(
      `COMMENT ON DATABASE ${plan.database} IS 'mortis-fullstack:${plan.id}'`,
    );
    await databaseProof();
    const java = resolve(toolEnv.JAVA_HOME, "bin/java");
    const jar = join(backend, "target/mortis-ai-backend-0.0.1-SNAPSHOT.jar");
    await command(
      "./mvnw",
      ["--batch-mode", "--no-transfer-progress", "package", "-DskipTests"],
      { cwd: backend, output: log("maven") },
    );
    const portraits = join(directory, "portraits");
    mkdirSync(portraits, { mode: 0o700 });
    const env = backendEnvironment(plan, port, password, portraits, toolEnv);
    const bootstrap = join(directory, "bootstrap-a");
    writeFileSync(
      bootstrap,
      `${accounts[0].email}\n${accounts[0].name}\n${accounts[0].password}\n`,
      { mode: 0o600 },
    );
    for (const operation of installationSteps) {
      stage = `installation ${operation}`;
      await databaseProof();
      await command(
        java,
        ["-jar", jar, ...installationArgs(plan, port, operation, bootstrap)],
        { env, output: log(`installation-${operation}`) },
      );
    }
    rmSync(bootstrap);
    // Test-only JDBC fixture follows SecurityIT; blocked without explicit opt-in.
    stage = "test-only member fixture";
    const unpacked = join(directory, "backend-classes");
    mkdirSync(unpacked, { mode: 0o700 });
    await command(resolve(toolEnv.JAVA_HOME, "bin/jar"), [
      "--extract",
      "--file",
      jar,
      "-C",
      unpacked,
    ]);
    const classpath = [
      join(unpacked, "BOOT-INF/classes"),
      join(unpacked, "BOOT-INF/lib/*"),
      directory,
    ].join(process.platform === "win32" ? ";" : ":");
    await command(resolve(toolEnv.JAVA_HOME, "bin/javac"), [
      "-cp",
      classpath,
      "-d",
      directory,
      join(frontend, "tests/support/fullstack/FixtureUsers.java"),
    ]);
    await databaseProof();
    await command(java, ["-cp", classpath, "FixtureUsers"], {
      env: {
        ...env,
        MORTIS_FULLSTACK_RUN_ID: plan.id,
        MORTIS_FULLSTACK_FIXTURE_USERS: "jdbc",
        ...(pilotCharacter
          ? { MORTIS_FULLSTACK_PILOT_CHARACTER: pilotCharacter }
          : {}),
      },
      input: [accounts[1], ...pool.flat()]
        .map((a) => `${a.email}\n${a.name}\n${a.password}\n`)
        .join(""),
      output: log("fixture-users"),
    });
    stage = "fake provider startup";
    const provider = await background(
      process.execPath,
      [join(frontend, "tests/support/openai.mjs")],
      {
        ...toolEnv,
        FAKE_LLM_PORT: String(plan.ports.provider),
        FAKE_LLM_PROVIDER: plan.llm,
      },
      directory,
      "provider",
    );
    await waitForReady(
      `http://127.0.0.1:${plan.ports.provider}/health`,
      (response) => response.status === 200,
      provider,
    );
    await databaseProof();
    stage = "backend startup";
    const app = await background(
      java,
      [
        "-jar",
        jar,
        ...(pilotCharacter
          ? [
              "--mortis.events.first-practice.enabled=true",
              `--mortis.events.first-practice.character-id=${pilotCharacter}`,
            ]
          : []),
      ],
      env,
      directory,
      "backend",
    );
    await waitForReady(
      `http://127.0.0.1:${plan.ports.backend}/api/auth/csrf`,
      async (response) =>
        response.status === 200 &&
        (await response.json()).headerName === "X-CSRF-TOKEN",
      app,
    );
    stage = "SSR build and startup";
    const frontendEnv = {
      ...toolEnv,
      MORTIS_FULLSTACK_DISPOSABLE: "1",
      NODE_ENV: "production",
      HOST: "127.0.0.1",
      PORT: String(plan.ports.frontend),
      BACKEND_API_URL: `http://127.0.0.1:${plan.ports.backend}`,
    };
    await command(
      process.execPath,
      [join(frontend, "node_modules/@react-router/dev/bin.js"), "build"],
      { cwd: frontend, env: frontendEnv, output: log("frontend-build") },
    );
    const web = await background(
      process.execPath,
      [join(frontend, "server/index.mjs")],
      frontendEnv,
      frontend,
      "frontend",
    );
    await waitForReady(
      `http://127.0.0.1:${plan.ports.frontend}/login`,
      (response) => response.status === 200,
      web,
    );
    stage = "same-origin account readiness";
    const fixtures = await verifyAccounts(plan, accounts);
    writeFileSync(
      join(directory, "identities.json"),
      JSON.stringify({ accounts, fixtures, pool, controlKey, pilotCharacter }),
      { mode: 0o600 },
    );
    readyServer = httpServer(async (request, response) => {
      if (request.method === "POST" && request.url?.startsWith("/expire/")) {
        const user = request.url.slice(8);
        if (
          request.headers["x-fixture-key"] !== controlKey ||
          !/^[a-f0-9-]{36}$/.test(user)
        ) {
          response.writeHead(403);
          response.end();
          return;
        }
        try {
          await databaseProof();
          await sql(
            `UPDATE spring_session SET expiry_time=0,last_access_time=0 WHERE principal_name='${user}' AND EXISTS (SELECT 1 FROM app_users WHERE id='${user}'::uuid AND normalized_email LIKE 'fullstack-%@example.test')`,
          );
          response.writeHead(204);
          response.end();
        } catch {
          response.writeHead(503);
          response.end();
        }
        return;
      }
      const healthy = [app, web, provider].every(
        (child) => child.exitCode === null && child.signalCode === null,
      );
      response.writeHead(
        request.url === "/ready" ? (healthy ? 200 : 503) : 404,
        { "Content-Type": "application/json", "Cache-Control": "no-store" },
      );
      response.end(
        JSON.stringify({
          ready: request.url === "/ready" && healthy,
          directory,
        }),
      );
    });
    await new Promise((done, fail) => {
      readyServer.once("error", fail);
      readyServer.listen(plan.ports.ready, "127.0.0.1", done);
    });
    console.log(
      "Isolated full-stack readiness passed: PostgreSQL 17, current application schema, actual backend/SSR, two identities and ownership. Credentials and session values were not printed.",
    );
    if (mode === "--serve") {
      console.log(
        `Disposable container: ${plan.name}. Private fixture directory: ${directory}. Stop with Ctrl-C; no Docker volumes are used.`,
      );
      await signals;
    }
  } catch (error) {
    const diagnostics = mkdtempSync(
      join(tmpdir(), `mortis-fullstack-diagnostics-${plan.id}-`),
    );
    chmodSync(diagnostics, 0o700);
    for (const name of readdirSync(directory).filter((name) =>
      name.endsWith(".log"),
    )) {
      copyFileSync(join(directory, name), join(diagnostics, name));
      chmodSync(join(diagnostics, name), 0o600);
    }
    console.error(
      `Private failure logs: ${diagnostics}. Do not publish raw logs.`,
    );
    throw new Error(
      `Isolated ${stage}: ${error instanceof Error ? error.message : "failed"}`,
      { cause: error },
    );
  } finally {
    await shutdown();
  }
}
async function freePort(port) {
  await new Promise((done, fail) => {
    const server = netServer();
    server.once("error", () =>
      fail(
        new Error(
          "A dedicated test port is occupied; existing services were not stopped.",
        ),
      ),
    );
    server.listen(port, "127.0.0.1", () => server.close(done));
  });
}
