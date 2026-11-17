import { createApp, publicOrigin } from "./app.mjs";

const origin = publicOrigin(process.env.PUBLIC_ORIGIN);
const host = process.env.HOST ?? "127.0.0.1";
if (!origin && !["127.0.0.1", "::1", "localhost"].includes(host))
  throw new Error("Non-loopback frontend binding requires PUBLIC_ORIGIN");
const build = await import("../build/server/index.js");
const server = createApp({ build, origin }).listen(
  Number(process.env.PORT ?? 3000),
  host,
);
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => server.close());
