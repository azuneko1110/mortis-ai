import express from "express";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { join } from "node:path";
import { createRequestHandler } from "@react-router/express";

const address = (ip) => ip?.replace(/^::ffff:/, "");
/** Tells the backend which address to rate-limit; see ClientNetwork.java. */
const clientIpHeader = "x-mortis-client-ip";
const loopback = (ip) => ["127.0.0.1", "::1"].includes(address(ip));

export function publicOrigin(value) {
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.origin !== value)
    throw new Error("PUBLIC_ORIGIN must be an HTTPS origin without a path");
  return url;
}

export function configureProxy(
  app,
  { origin = null, resolveProxy = () => lookup("caddy", { all: true }) },
) {
  // Only Docker DNS for the controlled Caddy service defines trusted peers.
  // No CIDR, hop-count-only trust, browser-supplied host or client-IP trust.
  let peers = new Set();
  app.set(
    "trust proxy",
    (ip, hop) => origin && hop === 0 && peers.has(address(ip)),
  );
  app.use(async (req, res, next) => {
    // Ours alone: set below from the trusted peer, never taken from a browser.
    delete req.headers[clientIpHeader];
    res.setHeader("Cache-Control", "private, no-store");
    if (
      req.method === "GET" &&
      req.url === "/healthz" &&
      loopback(req.socket.remoteAddress)
    )
      return res.sendStatus(204);
    if (!origin) {
      if (!loopback(req.socket.remoteAddress)) return res.sendStatus(403);
      // Direct loopback development never trusts forwarded headers.
      for (const key of Object.keys(req.headers))
        if (key.startsWith("x-forwarded-") || key === "forwarded")
          delete req.headers[key];
      return next();
    }
    try {
      peers = new Set(
        (await resolveProxy()).map((entry) => address(entry.address)),
      );
    } catch {
      return res.sendStatus(503);
    }
    if (!peers.has(address(req.socket.remoteAddress)))
      return res.sendStatus(403);
    if (
      req.headers.host !== origin.host ||
      req.headers["x-forwarded-host"] !== origin.host ||
      req.headers["x-forwarded-proto"] !== "https"
    )
      return res.sendStatus(400);
    // Caddy discards what the browser sent and writes the one address it saw.
    const client = req.headers["x-forwarded-for"]?.split(",").at(-1).trim();
    if (client && isIP(client)) req.headers[clientIpHeader] = address(client);
    delete req.headers["x-forwarded-for"];
    delete req.headers.forwarded;
    // The adapter constructs the canonical HTTPS URL; Origin is never rewritten.
    next();
  });
}

export function createApp({ build, ...options }) {
  const app = express();
  app.disable("x-powered-by");
  configureProxy(app, options);
  app.use(
    "/assets",
    express.static(join(build.assetsBuildDirectory, "assets"), {
      immutable: true,
      maxAge: "1y",
      setHeaders: (res) => res.removeHeader("Cache-Control"),
    }),
  );
  app.use(express.static(build.assetsBuildDirectory));
  app.all("/{*splat}", createRequestHandler({ build, mode: "production" }));
  // Never log URLs, credentials, request headers or application stack traces.
  app.use((_error, _req, res, _next) => {
    void _next; // Express identifies error middleware by its four arguments.
    if (res.headersSent) return res.destroy();
    res.status(500).type("text/plain").send("Request failed");
  });
  return app;
}
