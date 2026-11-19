import { randomUUID } from "node:crypto";
export const postgresImage = "pgvector/pgvector:0.8.7-pg17-trixie";
export const runLabel = "com.mortisai.fullstack.run";
export const purposeLabel = "com.mortisai.fullstack.purpose";
export const dataDirectory = "/var/lib/postgresql/data";
const reject = () => {
  throw new Error("Disposable full-stack isolation validation failed.");
};
export function validateEnvironment(env) {
  if (env.MORTIS_FULLSTACK_DISPOSABLE !== "1") reject();
  // Refuse ambiguity rather than overwrite an operator's database/provider settings.
  for (const key of Object.keys(env))
    if (
      /^(DB_|DATABASE_URL$|JDBC_DATABASE_URL$|PG[A-Z_]|SPRING_|OPENAI_|XAI_|EMBEDDING_|LLM_|SESSION_|APP_|PORTRAIT_|BACKEND_API_URL$|JAVA_TOOL_OPTIONS$|_JAVA_OPTIONS$|JDK_JAVA_OPTIONS$|MAVEN_OPTS$|NODE_OPTIONS$|DOCKER_HOST$|DOCKER_CONTEXT$)/.test(
        key,
      )
    )
      reject();
  const allowed = new Set([
    "MORTIS_FULLSTACK_DISPOSABLE",
    "MORTIS_FULLSTACK_FIXTURE_USERS",
    "MORTIS_FULLSTACK_FRONTEND_PORT",
    "MORTIS_FULLSTACK_BACKEND_PORT",
    "MORTIS_FULLSTACK_PROVIDER_PORT",
    "MORTIS_FULLSTACK_READY_PORT",
    "MORTIS_FULLSTACK_LLM_PROVIDER",
    "MORTIS_FULLSTACK_PILOT_EVENT",
  ]);
  for (const key of Object.keys(env))
    if (key.startsWith("MORTIS_FULLSTACK_") && !allowed.has(key)) reject();
  if (
    env.MORTIS_FULLSTACK_PILOT_EVENT !== undefined &&
    env.MORTIS_FULLSTACK_PILOT_EVENT !== "1"
  )
    reject();
  if (env.MORTIS_FULLSTACK_FIXTURE_USERS !== "jdbc")
    throw new Error(
      "Account B requires explicit approval of the test-only JDBC fixture approach; no supported user-provisioning API exists.",
    );
}
export function createPlan(env = {}, id = randomUUID().replaceAll("-", "")) {
  if (!/^[a-f0-9]{32}$/.test(id)) reject();
  const port = (key, fallback) => {
    const raw = env[key] ?? String(fallback);
    if (!/^\d{5}$/.test(raw)) reject();
    const value = Number(raw);
    if (value < 20000 || value > 65535) reject();
    return value;
  };
  const llm = env.MORTIS_FULLSTACK_LLM_PROVIDER ?? "openai";
  if (!["openai", "xai"].includes(llm)) reject();
  const ports = {
    frontend: port("MORTIS_FULLSTACK_FRONTEND_PORT", 54174),
    backend: port("MORTIS_FULLSTACK_BACKEND_PORT", 58089),
    provider: port("MORTIS_FULLSTACK_PROVIDER_PORT", 54198),
    ready: port("MORTIS_FULLSTACK_READY_PORT", 54175),
  };
  if (new Set(Object.values(ports)).size !== 4) reject();
  return Object.freeze({
    id,
    name: `mortis-fullstack-${id}`,
    database: `mortis_fullstack_${id}`,
    user: "mortis_fullstack",
    image: postgresImage,
    llm,
    ports: Object.freeze(ports),
  });
}
export function validatePlan(plan) {
  if (
    !plan ||
    !/^[a-f0-9]{32}$/.test(plan.id) ||
    plan.name !== `mortis-fullstack-${plan.id}` ||
    plan.database !== `mortis_fullstack_${plan.id}` ||
    plan.user !== "mortis_fullstack" ||
    plan.image !== postgresImage ||
    !["openai", "xai"].includes(plan.llm)
  )
    reject();
  if (
    !plan.ports ||
    new Set(Object.values(plan.ports)).size !== 4 ||
    Object.values(plan.ports).some(
      (port) => !Number.isInteger(port) || port < 20000 || port > 65535,
    )
  )
    reject();
}
export function dockerEndpoint(context) {
  const endpoint = context?.Endpoints?.docker?.Host;
  if (
    typeof endpoint !== "string" ||
    !endpoint.startsWith("unix:///") ||
    endpoint.includes("\n") ||
    endpoint.includes("\0")
  )
    reject();
  return endpoint;
}
export function containerArgs(plan, envFile) {
  validatePlan(plan);
  return [
    "create",
    "--name",
    plan.name,
    "--label",
    `${runLabel}=${plan.id}`,
    "--label",
    `${purposeLabel}=disposable`,
    "--env-file",
    envFile,
    "--publish",
    "127.0.0.1::5432",
    "--tmpfs",
    `${dataDirectory}:rw,nosuid,noexec,size=512m`,
    plan.image,
  ];
}
export function verifyContainer(plan, info, ownedId, running = true) {
  validatePlan(plan);
  if (
    !/^[a-f0-9]{64}$/.test(ownedId ?? "") ||
    info?.Id !== ownedId ||
    info.Name !== `/${plan.name}` ||
    info.Config?.Image !== postgresImage ||
    info.Config?.Labels?.[runLabel] !== plan.id ||
    info.Config?.Labels?.[purposeLabel] !== "disposable"
  )
    reject();
  const host = info.HostConfig;
  if (
    !host ||
    host.Privileged ||
    !["default", "bridge"].includes(host.NetworkMode) ||
    host.Binds?.length ||
    host.VolumesFrom?.length ||
    Object.keys(host.Tmpfs ?? {}).length !== 1 ||
    host.Tmpfs[dataDirectory] !== "rw,nosuid,noexec,size=512m"
  )
    reject();
  if (
    !Array.isArray(info.Mounts) ||
    info.Mounts.some(
      (mount) => mount.Type !== "tmpfs" || mount.Destination !== dataDirectory,
    )
  )
    reject();
  const bindings = host.PortBindings?.["5432/tcp"];
  if (
    Object.keys(host.PortBindings ?? {}).length !== 1 ||
    bindings?.length !== 1 ||
    bindings[0].HostIp !== "127.0.0.1"
  )
    reject();
  if (!running) return null;
  const published = info.NetworkSettings?.Ports?.["5432/tcp"];
  if (
    !info.State?.Running ||
    published?.length !== 1 ||
    published[0].HostIp !== "127.0.0.1" ||
    !/^\d+$/.test(published[0].HostPort)
  )
    reject();
  const port = Number(published[0].HostPort);
  if (
    port < 1024 ||
    port > 65535 ||
    [5432, 5433, ...Object.values(plan.ports)].includes(port)
  )
    reject();
  return port;
}
export function verifyTarget(plan, info, ownedId, jdbc) {
  const port = verifyContainer(plan, info, ownedId);
  const expected = `jdbc:postgresql://127.0.0.1:${port}/${plan.database}`;
  if (jdbc !== expected) reject();
  return port;
}
export function verifyDatabase(plan, text, marker = true) {
  const parts = text.trim().split("|");
  if (
    parts.length !== 4 ||
    parts[0] !== plan.database ||
    parts[1] !== plan.user ||
    !/^17\d{4}$/.test(parts[2]) ||
    (marker && parts[3] !== `mortis-fullstack:${plan.id}`)
  )
    reject();
}
export function cleanupArgs(plan, info, ownedId) {
  verifyContainer(plan, info, ownedId, false);
  return ["rm", "-f", ownedId]; // tmpfs only: never delete Docker volumes.
}
export const installationSteps = [
  "prepare",
  "bootstrap",
  "backfill",
  "finalize",
  "upgrade-security",
  "verify-security",
  "upgrade-schema",
  "verify-schema",
];
export function installationArgs(plan, port, step, bootstrap) {
  validatePlan(plan);
  if (
    !installationSteps.includes(step) ||
    !Number.isInteger(port) ||
    port === 5432 ||
    port === 5433 ||
    port < 1024 ||
    port > 65535
  )
    reject();
  return [
    `--installation-command=${step}`,
    `--confirm-database=127.0.0.1:${port}/${plan.database}`,
    ...(["verify-security", "verify-schema"].includes(step)
      ? []
      : ["--acknowledge-backup=true"]),
    ...(step === "bootstrap" ? [`--bootstrap-file=${bootstrap}`] : []),
  ];
}
export function cleanToolEnvironment(env) {
  return Object.fromEntries(
    ["PATH", "HOME", "USER", "LOGNAME", "TMPDIR", "JAVA_HOME", "LANG", "LC_ALL"]
      .filter((key) => env[key] !== undefined)
      .map((key) => [key, env[key]]),
  );
}
export function backendEnvironment(plan, port, password, portraits, toolEnv) {
  validatePlan(plan);
  if (
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535 ||
    [5432, 5433, ...Object.values(plan.ports)].includes(port)
  )
    reject();
  return {
    ...toolEnv,
    SPRING_CONFIG_LOCATION: "classpath:/application.yml",
    SPRING_DATASOURCE_URL: `jdbc:postgresql://127.0.0.1:${port}/${plan.database}`,
    SPRING_DATASOURCE_USERNAME: plan.user,
    SPRING_DATASOURCE_PASSWORD: password,
    DB_HOST: "127.0.0.1",
    DB_PORT: String(port),
    DB_NAME: plan.database,
    DB_USER: plan.user,
    DB_PASSWORD: password,
    APP_HOST: "127.0.0.1",
    APP_PORT: String(plan.ports.backend),
    SESSION_COOKIE_SECURE: "false",
    SESSION_TIMEOUT: "30m",
    PORTRAIT_STORAGE_DIR: portraits,
    LLM_PROVIDER: plan.llm,
    OPENAI_API_KEY: plan.llm === "openai" ? "test-fixture-key" : "",
    OPENAI_BASE_URL: `http://127.0.0.1:${plan.ports.provider}/v1`,
    OPENAI_MODEL: "gpt-4.1-mini",
    OPENAI_TIMEOUT_SECONDS: "10",
    XAI_API_KEY: plan.llm === "xai" ? "xai-fixture-key" : "",
    XAI_MODEL: "grok-4.7",
    XAI_TIMEOUT_SECONDS: "10",
    XAI_BASE_URL: `http://127.0.0.1:${plan.ports.provider}/v1`,
    EMBEDDING_API_KEY: "embedding-fixture-key",
    EMBEDDING_BASE_URL: `http://127.0.0.1:${plan.ports.provider}/v1`,
    EMBEDDING_DIMENSIONS: "3",
    EMBEDDING_TIMEOUT_SECONDS: "2",
    MEMORY_SEMANTIC_ENABLED: "true",
    MEMORY_LLM_MIN_TURNS: "1",
    SUMMARY_RECENT_TURNS: "2",
    SUMMARY_MIN_TURNS: "2",
  };
}
