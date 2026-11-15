// Deterministic local Responses API fixture; never contacts OpenAI.
import { createServer } from "node:http";
const xai = process.env.FAKE_LLM_PROVIDER === "xai";
let requests = [];
const embeddingRequests = [];
const server = createServer(async (req, res) => {
  if (req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify(
        req.url === "/__embeddings" ? embeddingRequests : requests,
      ),
    );
    return;
  }
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  if (req.url === "/v1/embeddings") {
    embeddingRequests.push(body);
    if (
      req.headers.authorization !== "Bearer embedding-fixture-key" ||
      body.model !== "text-embedding-3-small" ||
      body.dimensions !== 3 ||
      body.encoding_format !== "float"
    ) {
      res.writeHead(400);
      res.end("{}");
      return;
    }
    if (body.input.includes("[embedding-failure]")) {
      res.writeHead(503);
      res.end("{}");
      return;
    }
    const vector = /coffee|brew|latte|acidity|咖啡/i.test(body.input)
      ? [1, 0, 0]
      : /paint|art|绘画/i.test(body.input)
        ? [0, 1, 0]
        : [0, 0, 1];
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        model: body.model,
        data: [{ index: 0, embedding: vector }],
      }),
    );
    return;
  }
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
  const extraction = body.text?.format?.type === "json_schema";
  const text = extraction
    ? JSON.stringify({
        memories: JSON.parse(last)
          .slice(0, 3)
          .map((item) => ({
            messageId: item.messageId,
            category: "USER_PREFERENCE",
            content: item.content,
          })),
      })
    : "This is a local demo response from the fake OpenAI HTTP server. 你好 🌙";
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
