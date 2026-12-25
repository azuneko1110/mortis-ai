import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { request } from "node:http";
import { configureProxy, publicOrigin } from "../server/app.mjs";

const canonical = publicOrigin("https://mortis.example:4443");
const headers = {
  Host: canonical.host,
  "X-Forwarded-Host": canonical.host,
  "X-Forwarded-Proto": "https",
};
async function fixture(t, options) {
  const app = express();
  configureProxy(app, options);
  app.all("/{*splat}", (req, res) =>
    res.json({
      protocol: req.protocol,
      host: req.hostname,
      origin: req.headers.origin,
      forwardedFor: req.headers["x-forwarded-for"] ?? null,
      clientIp: req.headers["x-mortis-client-ip"],
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return (overrides = {}, path = "/") =>
    new Promise((resolve, reject) => {
      const outgoing = request(
        `http://127.0.0.1:${server.address().port}${path}`,
        {
          headers: { ...headers, ...overrides },
        },
        (incoming) => {
          const chunks = [];
          incoming.on("data", (chunk) => chunks.push(chunk));
          incoming.on("end", () =>
            resolve(
              new Response(
                incoming.statusCode === 204 ? null : Buffer.concat(chunks),
                {
                  status: incoming.statusCode,
                  headers: incoming.headers,
                },
              ),
            ),
          );
        },
      );
      outgoing.on("error", reject);
      outgoing.end();
    });
}

test("production origin accepts only canonical HTTPS origins", () => {
  for (const value of [
    "http://mortis.example",
    "https://user:secret@mortis.example",
    "https://mortis.example/",
    "https://mortis.example?x=1",
  ])
    assert.throws(() => publicOrigin(value));
  assert.equal(publicOrigin(undefined), null);
  assert.equal(canonical.host, "mortis.example:4443");
});
test("exact proxy peer and canonical headers reconstruct HTTPS without rewriting Origin", async (t) => {
  const call = await fixture(t, {
    origin: canonical,
    resolveProxy: async () => [{ address: "::ffff:127.0.0.1" }],
  });
  const response = await call({
    Origin: "https://evil.example",
    "X-Forwarded-For": "198.51.100.1",
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    protocol: "https",
    host: "mortis.example",
    origin: "https://evil.example",
    forwardedFor: null,
    clientIp: "198.51.100.1",
  });
});
test("direct peers cannot spoof Caddy forwarding headers", async (t) => {
  const call = await fixture(t, {
    origin: canonical,
    resolveProxy: async () => [{ address: "192.0.2.10" }],
  });
  assert.equal((await call()).status, 403);
  assert.equal((await call({}, "/healthz")).status, 204);
});
test("proxy DNS failure fails closed", async (t) => {
  const call = await fixture(t, {
    origin: canonical,
    resolveProxy: async () => {
      throw new Error("DNS unavailable");
    },
  });
  assert.equal((await call()).status, 503);
});
test("trusted peer still cannot select arbitrary hosts or forwarded schemes", async (t) => {
  const call = await fixture(t, {
    origin: canonical,
    resolveProxy: async () => [{ address: "127.0.0.1" }],
  });
  for (const bad of [
    { Host: "evil.example" },
    { "X-Forwarded-Host": "evil.example" },
    { "X-Forwarded-Proto": "http" },
    { "X-Forwarded-Proto": "https, http" },
    { "X-Forwarded-Host": `${canonical.host}, evil.example` },
  ])
    assert.equal((await call(bad)).status, 400);
});
test("loopback development ignores all forwarded headers", async (t) => {
  const call = await fixture(t, {});
  const response = await call({
    Host: "localhost",
    "X-Mortis-Client-IP": "203.0.113.9",
    "X-Forwarded-For": "198.51.100.1",
  });
  assert.deepEqual(await response.json(), {
    protocol: "http",
    host: "localhost",
    forwardedFor: null,
  });
});
test("the client address comes from the trusted peer, never from the browser", async (t) => {
  const call = await fixture(t, {
    origin: canonical,
    resolveProxy: async () => [{ address: "127.0.0.1" }],
  });
  const spoofed = { "X-Mortis-Client-IP": "203.0.113.9" };
  const seen = async (extra) =>
    (await (await call({ ...spoofed, ...extra })).json()).clientIp;
  assert.equal(await seen({}), undefined);
  assert.equal(await seen({ "X-Forwarded-For": "not an address" }), undefined);
  assert.equal(
    await seen({ "X-Forwarded-For": "203.0.113.9, 2001:db8::1" }),
    "2001:db8::1",
  );
});
