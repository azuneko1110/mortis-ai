// Checks the in-memory REST fixture that every e2e test runs against
// (tests/support/backend.mjs) against the backend's real contract in
// ../api/openapi.json, which ApiContractIT keeps in sync with the controllers.
// Without this, the fixture can drift from the backend and e2e tests still pass.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const fixture = "http://127.0.0.1:4199";
const seed = `${fixture}/__seed`;
const spec = JSON.parse(
  readFileSync(new URL("../../api/openapi.json", import.meta.url), "utf8"),
);

/**
 * Plain Java fields carry no nullability, so the spec cannot say which fields may be
 * null. Presence, names, types and enum values are checked; null is tolerated for any
 * property (the frontend parsers enforce which ones may really be null).
 */
function allowNullProperties(node) {
  if (Array.isArray(node)) return node.map(allowNullProperties);
  if (node === null || typeof node !== "object") return node;
  const copy = Object.fromEntries(
    Object.entries(node).map(([key, value]) => [
      key,
      allowNullProperties(value),
    ]),
  );
  if (copy.properties && typeof copy.properties === "object")
    copy.properties = Object.fromEntries(
      Object.entries(copy.properties).map(([key, schema]) => [
        key,
        { anyOf: [schema, { type: "null" }] },
      ]),
    );
  return copy;
}

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addFormat("binary", true);
ajv.addSchema(allowNullProperties(spec), "openapi");

const pointer = (...parts) =>
  parts
    .map((p) => String(p).replaceAll("~", "~0").replaceAll("/", "~1"))
    .join("/");

/** The spec operation whose path template matches a concrete API path. */
function operation(method, path) {
  for (const [template, item] of Object.entries(spec.paths)) {
    const pattern = new RegExp(
      "^" + template.replace(/\{[^}]+\}/g, "[^/]+") + "$",
    );
    if (pattern.test(path) && item[method.toLowerCase()])
      return { template, op: item[method.toLowerCase()] };
  }
  return null;
}

function validator(template, method, section, ...rest) {
  return ajv.compile({
    $ref:
      "openapi#/" +
      pointer("paths", template, method.toLowerCase(), section, ...rest),
  });
}

function describe(errors) {
  return (errors ?? [])
    .slice(0, 8)
    .map(
      (e) =>
        `${e.instancePath || "(root)"} ${e.message} ${JSON.stringify(e.params)}`,
    )
    .join("\n  ");
}

/**
 * Sends one request through the fixture's seed namespace (no login or CSRF), checks the
 * request body against the operation's request schema and the JSON response against its
 * success response schema, and returns the parsed body.
 */
async function call(method, path, body) {
  const found = operation(method, path.split("?")[0]);
  assert.ok(
    found,
    `${method} ${path} is not part of the backend API (api/openapi.json)`,
  );
  const { template, op } = found;
  if (body !== undefined) {
    const types = Object.keys(op.requestBody?.content ?? {});
    assert.ok(
      types.length,
      `${method} ${template} takes no request body in the spec`,
    );
    const check = validator(
      template,
      method,
      "requestBody",
      "content",
      types[0],
      "schema",
    );
    assert.ok(
      check(body),
      `Test request for ${method} ${template} does not match the spec:\n  ${describe(check.errors)}`,
    );
  }
  const response = await fetch(seed + path, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  assert.ok(
    response.ok,
    `Fixture answered ${method} ${path} with ${response.status}: ${text.slice(0, 200)}`,
  );
  if (!text) return undefined;
  const value = JSON.parse(text);
  const [code, success] =
    Object.entries(op.responses).find(([status]) => status.startsWith("2")) ??
    [];
  assert.ok(
    success?.content,
    `${method} ${template} documents no JSON success response`,
  );
  const type = Object.keys(success.content)[0];
  const check = validator(
    template,
    method,
    "responses",
    code,
    "content",
    type,
    "schema",
  );
  assert.ok(
    check(value),
    `Fixture response for ${method} ${template} does not match the backend contract:\n  ${describe(check.errors)}`,
  );
  return value;
}

async function startFixture() {
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("./support/backend.mjs", import.meta.url))],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null)
      throw new Error(`Fixture exited early (is port 4199 in use?): ${stderr}`);
    try {
      if ((await fetch(`${fixture}/__generation-stats`)).ok) return child;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  child.kill();
  throw new Error(`Fixture did not start: ${stderr}`);
}

test("the e2e REST fixture follows the backend API contract", async (t) => {
  const child = await startFixture();
  t.after(() => child.kill());
  await fetch(`${fixture}/__reset`, { method: "POST" });

  const character = await call("POST", "/api/v1/characters", {
    name: "Luna",
    avatar: "moon",
    description: "A calm companion",
    personality: "Kind",
    systemPrompt: "Speak gently",
  });
  await call("GET", "/api/v1/characters");
  await call("GET", `/api/v1/characters/${character.id}`);
  await call("PUT", `/api/v1/characters/${character.id}`, {
    name: "Luna",
    avatar: "moon",
    description: "Still calm",
    personality: "Kind",
    systemPrompt: "Speak gently",
  });

  const conversation = await call("POST", "/api/v1/conversations", {
    title: "Evening chat",
    characterId: character.id,
  });
  await call("GET", "/api/v1/conversations");
  const library = await call("GET", "/api/v1/navigation/characters");
  assert.equal(library.items[0].latestConversationId, conversation.id);
  assert.equal("systemPrompt" in library.items[0], false);
  assert.equal("exampleDialogues" in library.items[0], false);
  const sidebar = await call("GET", "/api/v1/navigation/conversations");
  assert.equal(sidebar.items[0].id, conversation.id);
  assert.equal(sidebar.imagesEnabled, true);
  const refresh = await call(
    "GET",
    `/api/v1/characters/${character.id}/state/refresh`,
  );
  assert.equal(refresh.pending, false);
  assert.equal(refresh.state.characterId, character.id);
  await call("GET", `/api/v1/conversations/${conversation.id}`);
  await call("PUT", `/api/v1/conversations/${conversation.id}`, {
    title: "Renamed chat",
  });

  await call("POST", `/api/v1/conversations/${conversation.id}/messages`, {
    role: "USER",
    content: "Hello there",
  });
  await call("GET", `/api/v1/conversations/${conversation.id}/messages`);
  await call("GET", `/api/v1/conversations/${conversation.id}/messages/window`);
  await call("GET", "/api/v1/messages/search?q=Hello&scope=ALL_CONVERSATIONS");

  const entry = await call("POST", `/api/v1/characters/${character.id}/lore`, {
    name: "Moon garden",
    content: "A quiet garden that only opens at night.",
    keywords: [],
    activationMode: "ALWAYS",
  });
  await call("GET", `/api/v1/characters/${character.id}/lore`);
  await call("GET", `/api/v1/characters/${character.id}/lore/${entry.id}`);

  await call("POST", `/api/v1/characters/${character.id}/memories`, {
    category: "USER_PREFERENCE",
    content: "Prefers tea in the evening",
  });
  await call("GET", `/api/v1/characters/${character.id}/memories`);
  await call("GET", `/api/v1/characters/${character.id}/memory-settings`);

  await call("GET", `/api/v1/characters/${character.id}/state`);
  await call("GET", `/api/v1/conversations/${conversation.id}/summary`);
  await call("GET", `/api/v1/characters/${character.id}/portraits`);
  await call("GET", "/api/v1/gallery");

  await call("PUT", `/api/v1/characters/${character.id}/publication`);
  const discover = await call("GET", "/api/v1/public-characters");
  assert.equal(discover.items[0].id, character.id);
  const shared = await call("GET", `/api/v1/public-characters/${character.id}`);
  assert.equal(shared.lore.length, 1);
  await call("POST", `/api/v1/public-characters/${character.id}/copies`);
  await call("DELETE", `/api/v1/characters/${character.id}/publication`);
});
