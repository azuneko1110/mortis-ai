import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createPlan,
  validateEnvironment,
  validatePlan,
  dockerEndpoint,
  containerArgs,
  verifyContainer,
  verifyTarget,
  verifyDatabase,
  cleanupArgs,
  cleanToolEnvironment,
  backendEnvironment,
  installationSteps,
  installationArgs,
  runLabel,
  purposeLabel,
  dataDirectory,
} from "./support/fullstack-isolation.mjs";
import { verifyAccounts } from "./support/fullstack-readiness.mjs";
const env = {
  MORTIS_FULLSTACK_DISPOSABLE: "1",
  MORTIS_FULLSTACK_FIXTURE_USERS: "jdbc",
};
const plan = createPlan(env, "a".repeat(32));
const id = "b".repeat(64);
function inspect() {
  return {
    Id: id,
    Name: `/${plan.name}`,
    Config: {
      Image: plan.image,
      Labels: { [runLabel]: plan.id, [purposeLabel]: "disposable" },
    },
    HostConfig: {
      Privileged: false,
      NetworkMode: "bridge",
      Binds: [],
      VolumesFrom: [],
      Tmpfs: { [dataDirectory]: "rw,nosuid,noexec,size=512m" },
      PortBindings: { "5432/tcp": [{ HostIp: "127.0.0.1", HostPort: "" }] },
    },
    Mounts: [{ Type: "tmpfs", Destination: dataDirectory }],
    State: { Running: true },
    NetworkSettings: {
      Ports: { "5432/tcp": [{ HostIp: "127.0.0.1", HostPort: "55432" }] },
    },
  };
}
test("isolation requires explicit disposable and JDBC fixture opt-ins", () => {
  assert.doesNotThrow(() => validateEnvironment(env));
  assert.doesNotThrow(() =>
    validateEnvironment({ ...env, MORTIS_FULLSTACK_PILOT_EVENT: "1" }),
  );
  for (const value of ["0", "true", "false", "arbitrary-character"])
    assert.throws(() =>
      validateEnvironment({ ...env, MORTIS_FULLSTACK_PILOT_EVENT: value }),
    );
  assert.throws(() => validateEnvironment({}));
  assert.throws(() =>
    validateEnvironment({ MORTIS_FULLSTACK_DISPOSABLE: "1" }),
  );
  for (const key of [
    "DB_NAME",
    "DATABASE_URL",
    "PGHOST",
    "SPRING_CONFIG_LOCATION",
    "OPENAI_API_KEY",
    "BACKEND_API_URL",
    "JAVA_TOOL_OPTIONS",
    "NODE_OPTIONS",
    "DOCKER_HOST",
    "MORTIS_FULLSTACK_DATABASE_URL",
  ])
    assert.throws(() => validateEnvironment({ ...env, [key]: "unsafe" }));
});
test("unique plans reject existing database identities, images and port collisions", () => {
  assert.notEqual(createPlan(env).database, createPlan(env).database);
  assert.throws(() => validatePlan({ ...plan, database: "mortis_ai" }));
  assert.throws(() => validatePlan({ ...plan, name: "postgres" }));
  assert.throws(() => validatePlan({ ...plan, image: "postgres:latest" }));
  assert.throws(() =>
    createPlan({ ...env, MORTIS_FULLSTACK_BACKEND_PORT: "5432" }),
  );
  assert.throws(() =>
    createPlan({ ...env, MORTIS_FULLSTACK_BACKEND_PORT: "54174" }),
  );
});
test("only local Docker Unix sockets are accepted", () => {
  assert.equal(
    dockerEndpoint({
      Endpoints: { docker: { Host: "unix:///tmp/docker.sock" } },
    }),
    "unix:///tmp/docker.sock",
  );
  for (const Host of [
    "tcp://127.0.0.1:2375",
    "ssh://server",
    "unix://relative",
    "unix:///tmp/a\n",
  ])
    assert.throws(() => dockerEndpoint({ Endpoints: { docker: { Host } } }));
});
test("fresh container uses loopback, protected env-file and tmpfs without volumes", () => {
  const args = containerArgs(plan, "/private/fixture.env");
  assert.ok(args.includes("127.0.0.1::5432"));
  assert.ok(args.includes(`${dataDirectory}:rw,nosuid,noexec,size=512m`));
  assert.ok(!args.includes("--volume") && !args.includes("-v"));
  assert.equal(verifyContainer(plan, inspect(), id), 55432);
  assert.deepEqual(cleanupArgs(plan, inspect(), id), ["rm", "-f", id]);
});
test("cleanup and migration refuse unknown provenance, existing mounts or public bindings", () => {
  const mutations = [
    (i) => {
      i.Id = "c".repeat(64);
    },
    (i) => {
      i.Name = "/developer-postgres";
    },
    (i) => {
      delete i.Config.Labels[runLabel];
    },
    (i) => {
      i.HostConfig.Binds = ["postgres_data:/var/lib/postgresql/data"];
    },
    (i) => {
      i.HostConfig.VolumesFrom = ["developer-postgres"];
    },
    (i) => {
      i.Mounts = [{ Type: "volume", Destination: dataDirectory }];
    },
    (i) => {
      i.HostConfig.NetworkMode = "host";
    },
    (i) => {
      i.HostConfig.Privileged = true;
    },
    (i) => {
      i.HostConfig.Tmpfs = {};
    },
    (i) => {
      i.HostConfig.PortBindings["5432/tcp"][0].HostIp = "0.0.0.0";
    },
  ];
  for (const mutate of mutations) {
    const info = inspect();
    mutate(info);
    assert.throws(() => verifyContainer(plan, info, id));
    assert.throws(() => cleanupArgs(plan, info, id));
  }
  assert.throws(() => cleanupArgs(plan, inspect(), undefined));
  const stopped = inspect();
  stopped.State.Running = false;
  assert.throws(() => verifyContainer(plan, stopped, id));
  assert.deepEqual(cleanupArgs(plan, stopped, id), ["rm", "-f", id]);
});
test("migration target must match fresh inspected container and PG17 ownership marker", () => {
  const jdbc = `jdbc:postgresql://127.0.0.1:55432/${plan.database}`;
  assert.equal(verifyTarget(plan, inspect(), id, jdbc), 55432);
  for (const url of [
    "jdbc:postgresql://127.0.0.1:5432/mortis_ai",
    jdbc + "?currentSchema=public",
    jdbc.replace("55432", "55433"),
    jdbc.replace("127.0.0.1", "localhost"),
  ])
    assert.throws(() => verifyTarget(plan, inspect(), id, url));
  const row = `${plan.database}|${plan.user}|170007|mortis-fullstack:${plan.id}`;
  assert.doesNotThrow(() => verifyDatabase(plan, row));
  for (const value of [
    row.replace(plan.database, "mortis_ai"),
    row.replace("170007", "160007"),
    row.replace(plan.id, "unknown"),
  ])
    assert.throws(() => verifyDatabase(plan, value));
});
test("supported installation sequence confirms exact disposable target on each operation", () => {
  assert.deepEqual(installationSteps, [
    "prepare",
    "bootstrap",
    "backfill",
    "finalize",
    "upgrade-security",
    "verify-security",
    "upgrade-schema",
    "verify-schema",
  ]);
  for (const step of installationSteps) {
    const args = installationArgs(plan, 55432, step, "/private/bootstrap");
    assert.ok(
      args.includes(`--confirm-database=127.0.0.1:55432/${plan.database}`),
    );
    assert.equal(
      args.includes("--bootstrap-file=/private/bootstrap"),
      step === "bootstrap",
    );
  }
  assert.throws(() => installationArgs(plan, 5432, "prepare"));
  assert.throws(() => installationArgs(plan, 55432, "clean"));
});
test("child environments drop ambient settings and use only disposable local endpoints", () => {
  const clean = cleanToolEnvironment({
    HOME: "/home/test",
    PATH: "/bin",
    JAVA_HOME: "/java",
    DB_NAME: "mortis_ai",
    OPENAI_API_KEY: "do-not-inherit",
    NODE_OPTIONS: "unsafe",
  });
  assert.deepEqual(clean, {
    PATH: "/bin",
    HOME: "/home/test",
    JAVA_HOME: "/java",
  });
  const backend = backendEnvironment(
    plan,
    55432,
    "synthetic",
    "/private/portraits",
    clean,
  );
  assert.equal(backend.DB_NAME, plan.database);
  assert.equal(backend.SPRING_CONFIG_LOCATION, "classpath:/application.yml");
  assert.equal(backend.APP_HOST, "127.0.0.1");
  for (const key of ["OPENAI_BASE_URL", "XAI_BASE_URL", "EMBEDDING_BASE_URL"])
    assert.equal(backend[key], `http://127.0.0.1:${plan.ports.provider}/v1`);
  assert.throws(() =>
    backendEnvironment(plan, 5432, "synthetic", "/private", clean),
  );
});
const accounts = [
  { email: "a@example.test", password: "synthetic-a" },
  { email: "b@example.test", password: "synthetic-b" },
];
function mockResources({
  rotation = true,
  leak = false,
  missingCookie = false,
  loginStatus = 200,
} = {}) {
  let next = 0;
  const sessions = new Map();
  const calls = [];
  const json = (value, status = 200, cookie) =>
    new Response(JSON.stringify(value), {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...(cookie ? { "Set-Cookie": cookie } : {}),
      },
    });
  const fetch = async (url, options) => {
    const path = new URL(url).pathname;
    const cookie = options.headers.Cookie;
    calls.push({ path, cookie });
    let session = sessions.get(cookie);
    if (path === "/auth/csrf") {
      if (!session) {
        session = { token: `csrf-${++next}` };
        sessions.set(`MORTIS_SESSION=initial-${next}`, session);
        return json(
          { token: session.token, headerName: "X-CSRF-TOKEN" },
          200,
          missingCookie
            ? undefined
            : `MORTIS_SESSION=initial-${next}; HttpOnly`,
        );
      }
      return json({ token: session.token, headerName: "X-CSRF-TOKEN" });
    }
    if (path === "/auth/login") {
      assert.equal(options.headers["X-CSRF-TOKEN"], session?.token);
      const input = JSON.parse(options.body);
      const index = accounts.findIndex(
        (account) =>
          account.email === input.email && account.password === input.password,
      );
      assert.ok(index >= 0);
      session.profile = {
        id: `user-${index}`,
        email: input.email,
        status: "ACTIVE",
        role: index === 0 ? "ADMIN" : "MEMBER",
      };
      sessions.set(`MORTIS_SESSION=rotated-${index}`, session);
      return json(
        session.profile,
        loginStatus,
        rotation ? `MORTIS_SESSION=rotated-${index}; HttpOnly` : undefined,
      );
    }
    assert.ok(session?.profile);
    if (path === "/resources/mutations") {
      assert.equal(options.headers["X-CSRF-TOKEN"], session.token);
      assert.equal(session.profile.id, "user-0");
      return json({
        value: {
          id:
            JSON.parse(options.body).operation === "character.create"
              ? "character-a"
              : "conversation-a",
        },
      });
    }
    if (path.endsWith("/export"))
      return json({}, session.profile.id === "user-0" || leak ? 200 : 404);
    if (path === "/auth/me") return json(session.profile);
    throw new Error("Unexpected resource");
  };
  return { fetch, calls };
}
test("readiness bootstraps two sessions, rotates IDs, refreshes CSRF and checks A ownership/B denial", async () => {
  const mock = mockResources();
  assert.deepEqual(await verifyAccounts(plan, accounts, mock.fetch), {
    characterId: "character-a",
    conversationId: "conversation-a",
  });
  assert.deepEqual(
    mock.calls
      .filter((call) => call.path === "/auth/me")
      .map((call) => call.cookie),
    ["MORTIS_SESSION=rotated-0", "MORTIS_SESSION=rotated-1"],
  );
});
for (const [name, options] of [
  ["missing initial cookie", { missingCookie: true }],
  ["missing rotation", { rotation: false }],
  ["failed bootstrap login", { loginStatus: 401 }],
  ["cross-account access", { leak: true }],
])
  test(`readiness refuses ${name} without claiming success`, async () => {
    await assert.rejects(
      verifyAccounts(plan, accounts, mockResources(options).fetch),
      (error) =>
        !error.message.includes("synthetic") &&
        !error.message.includes("csrf-"),
    );
  });

test("startup readiness tolerates connection refusal but requires a successful public contract", async () => {
  const { waitForReady } = await import("./support/fullstack-readiness.mjs");
  let clock = 0,
    attempts = 0;
  await waitForReady(
    "http://127.0.0.1:58089/api/auth/csrf",
    async (r) =>
      r.status === 200 && (await r.json()).headerName === "X-CSRF-TOKEN",
    { exitCode: null, signalCode: null },
    {
      now: () => clock,
      pause: async (ms) => {
        clock += ms;
      },
      fetch: async () => {
        if (++attempts === 1) throw new Error("connection refused");
        return new Response(JSON.stringify({ headerName: "X-CSRF-TOKEN" }), {
          status: attempts === 2 ? 503 : 200,
        });
      },
    },
  );
  assert.equal(attempts, 3);
});
test("startup refuses exited services and unavailable resources without hanging", async () => {
  const { waitForReady } = await import("./support/fullstack-readiness.mjs");
  await assert.rejects(
    waitForReady("http://localhost/health", () => true, {
      exitCode: 1,
      signalCode: null,
    }),
    /exited/,
  );
  let clock = 0;
  await assert.rejects(
    waitForReady("http://localhost/health", () => false, null, {
      now: () => clock,
      pause: async (ms) => {
        clock += ms;
      },
      timeout: 500,
      fetch: async () => new Response(null, { status: 503 }),
    }),
    /timed out/,
  );
});
