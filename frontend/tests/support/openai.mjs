// Deterministic local Responses API fixture; never contacts OpenAI.
import { createServer } from "node:http";
const xai = process.env.FAKE_LLM_PROVIDER === "xai";
let requests = [];
const server = createServer(async (req, res) => {
  if (req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(requests));
    return;
  }
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  if (
    xai &&
    (req.headers.authorization !== "Bearer xai-fixture-key" ||
      body.model !== "grok-4.7" ||
      body.store !== false ||
      !Array.isArray(body.tools) ||
      body.tools.length ||
      body.input.some(
        (item) => !["system", "user", "assistant"].includes(item.role),
      ))
  ) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        code: "INVALID_ARGUMENT",
        error: "Invalid xAI test request",
      }),
    );
    return;
  }
  requests.push(body);
  const last = body.input.at(-1)?.content ?? "";
  if (last.includes("[rate-limit]")) {
    res.writeHead(429);
    res.end("{}");
    return;
  }
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const event = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
  event({ type: "response.created" });
  if (xai)
    event({
      type: "response.reasoning_text.delta",
      delta: "PRIVATE_REASONING_NOT_VISIBLE",
    });
  const text =
    "This is a local demo response from the fake OpenAI HTTP server. 你好 🌙";
  const first = setTimeout(
    () =>
      event({ type: "response.output_text.delta", delta: text.slice(0, 28) }),
    80,
  );
  const second = setTimeout(
    () => event({ type: "response.output_text.delta", delta: text.slice(28) }),
    300,
  );
  const end = setTimeout(() => {
    event({
      type: "response.completed",
      response: {
        status: "completed",
        ...(xai
          ? {
              output: [
                {
                  type: "reasoning",
                  encrypted_content: "PRIVATE_REASONING_NOT_VISIBLE",
                },
              ],
            }
          : {}),
      },
    });
    res.end();
  }, 700);
  res.on("close", () => {
    clearTimeout(first);
    clearTimeout(second);
    clearTimeout(end);
  });
});
server.listen(4198, "127.0.0.1");
