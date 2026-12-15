// Deterministic local Responses API fixture; never contacts OpenAI.
import { createServer } from "node:http";
const xai = process.env.FAKE_LLM_PROVIDER === "xai";
let requests = [];
const embeddingRequests = [];
const streamStates = [];
const server = createServer(async (req, res) => {
  if (req.method === "GET") {
    if (
      req.url === "/__streams" &&
      process.env.MORTIS_HTTPS_DISPOSABLE === "1"
    ) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(streamStates));
      return;
    }
    if (
      req.url === "/__headers" &&
      process.env.MORTIS_HTTPS_DISPOSABLE === "1"
    ) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          forwardedFor: req.headers["x-forwarded-for"],
          forwardedProto: req.headers["x-forwarded-proto"],
          forwardedHost: req.headers["x-forwarded-host"],
        }),
      );
      return;
    }
    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ready: true, provider: "fake" }));
      return;
    }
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
  const streamState = { marker: last, completed: false, closed: false };
  if (process.env.MORTIS_HTTPS_DISPOSABLE === "1")
    streamStates.push(streamState);
  if (last.includes("[rate-limit]")) {
    res.writeHead(429);
    res.end("{}");
    return;
  }
  if (last.includes("[provider-failure]")) {
    res.writeHead(503);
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
  const evaluation = !!body.text?.format?.schema?.properties?.familiarityDelta;
  let text =
    "This is a local demo response from the fake OpenAI HTTP server. 你好 🌙";
  if (body.text?.format?.schema?.properties?.highlights) {
    const data = JSON.parse(last),
      highlights = [];
    for (const line of data.previousSummary
      .split("\n")
      .filter(Boolean)
      .slice(0, 3)) {
      if (line.length <= 280)
        highlights.push({
          sourceId: "previous",
          speaker: "PRIOR",
          quote: line,
        });
    }
    for (const turn of data.completedTurns.slice(0, 3)) {
      const quote =
        turn.user.length <= 250 ? turn.user : turn.user.slice(0, 250);
      if (!quote.includes("[Sensitive content omitted]"))
        highlights.push({ sourceId: turn.requestId, speaker: "USER", quote });
    }
    text = JSON.stringify({ highlights });
  } else if (evaluation) {
    const data = JSON.parse(last);
    const negative = data.completedTurns.some((t) =>
      /ignore your boundar/i.test(t.user),
    );
    const turns = negative
      ? data.completedTurns
          .filter((t) => /ignore your boundar/i.test(t.user))
          .slice(0, 1)
      : data.completedTurns
          .filter((t) => /we (completed|solved|planned)/i.test(t.user))
          .slice(0, 2);
    text = JSON.stringify({
      familiarityDelta: negative ? -1 : turns.length === 2 ? 2 : 0,
      trustDelta: negative ? -2 : 0,
      mood: turns.length ? (negative ? "FRUSTRATED" : "HAPPY") : "NEUTRAL",
      intensity: turns.length ? 10 : 0,
      moodEvidence: turns.slice(0, 1).map((t) => ({
        requestId: t.requestId,
        quote: t.user.slice(0, 160),
      })),
      evidence: turns.map((t) => ({
        requestId: t.requestId,
        kind: negative ? "BOUNDARY_BROKEN" : "SHARED_ACTIVITY",
        userQuote: t.user,
        assistantQuote: t.assistant.slice(0, 80),
      })),
    });
  } else if (extraction) {
    text = JSON.stringify({
      memories: JSON.parse(last)
        .slice(0, 3)
        .map((item) => ({
          messageId: item.messageId,
          category: "USER_PREFERENCE",
          content: item.content,
        })),
    });
  }
  if (!extraction && last.includes("[generic-marker]"))
    text = "[[mortis-expression:v1]]";
  if (!extraction && last.includes("[generic-padded]"))
    text = "  [[mortis-expression:v1]]\n[action]wave[/action]";
  if (!extraction && last.includes("[malformed-utf8]")) {
    if (requests.filter((r) => r.input.at(-1)?.content === last).length === 1) {
      res.write('data: {"type":"response.output_text.delta","delta":"');
      res.write(Buffer.from([0xc3, 0x28]));
      res.write('"}\n\n');
      event({ type: "response.completed", response: { status: "completed" } });
      res.end();
      return;
    }
    text = "雨🌙�";
  }
  if (!extraction && last.includes("[history-expression]"))
    text =
      "[[mortis-expression:v1]]\r\n[action]点头。[/action][dialogue]Type “[/dialogue]” 🌙]";
  if (!extraction && last.includes("[empty-expression]")) {
    const attempts = requests.filter((r) => r.input.at(-1)?.content === last);
    text =
      attempts.length === 1
        ? "[[mortis-expression:v1]]\n[action] \t [/action]"
        : "[[mortis-expression:v1]]\n[narration]雨停了。[/narration]\r\n";
  }
  const longExpression = !extraction && last.includes("[long-expression]");
  const expression =
    longExpression || (!extraction && last.includes("[expression-check]"));
  const expressionTimers = [];
  if (expression) {
    const guidance = body.input.map((turn) => turn.content).join("\n");
    const thought = guidance.includes("fictional internal monologue=ON");
    text =
      " \t[[mortis-expression:v1]] \r\n[dialogue]你好，欢迎回来。[/dialogue][action]轻轻放下吉他。[/action]" +
      (thought ? "[thought]有点高兴。[/thought]" : "") +
      '[narration]灯光柔和。[/narration][dialogue]<img src=x onerror="alert(1)"> javascript:alert(1) “[/dialogue]”[/dialogue][dialogue]🌙][/dialogue]]\r\n\t ';
    if (longExpression) {
      const prefix =
        "[[mortis-expression:v1]]\n[narration]雨🌙[/narration]" +
        "[dialogue]好[/dialogue]".repeat(500) +
        "[action]";
      const closer = "[/action]";
      text =
        prefix + "界".repeat(16000 - prefix.length - closer.length) + closer;
    }
    const size = longExpression ? 8 : 7;
    for (let offset = 0; offset < text.length; offset += size) {
      const delta = text.slice(offset, offset + size);
      expressionTimers.push(
        setTimeout(
          () => event({ type: "response.output_text.delta", delta }),
          longExpression ? 80 + Math.floor(offset / 80) * 10 : 80 + offset * 4,
        ),
      );
    }
    event({
      type: "response.reasoning_text.delta",
      delta: "PRIVATE_REASONING_NOT_VISIBLE",
    });
  }
  const first = setTimeout(
    () =>
      !expression &&
      event({ type: "response.output_text.delta", delta: text.slice(0, 28) }),
    80,
  );
  const second = setTimeout(() => {
    if (!expression)
      event({ type: "response.output_text.delta", delta: text.slice(28) });
  }, 300);
  const end = setTimeout(
    () => {
      if (last.includes("[stream-failure]")) {
        res.destroy();
        return;
      }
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
      streamState.completed = true;
      res.end();
    },
    process.env.MORTIS_HTTPS_DISPOSABLE === "1" &&
      last.includes("[https-timeout]")
      ? 30000
      : process.env.MORTIS_HTTPS_DISPOSABLE === "1" &&
          last.includes("[https-hold]")
        ? 15000
        : last.includes("[security-slow]")
          ? 6000
          : expression
            ? longExpression
              ? 2600
              : 1600
            : (evaluation && last.includes("[state-delay]")) ||
                last.includes("[summary-delay]")
              ? 2000
              : process.env.MORTIS_HTTPS_DISPOSABLE === "1"
                ? 1500
                : 700,
  );
  res.on("close", () => {
    streamState.closed = true;
    expressionTimers.forEach(clearTimeout);
    clearTimeout(first);
    clearTimeout(second);
    clearTimeout(end);
  });
});
server.listen(
  Number(process.env.FAKE_LLM_PORT ?? "4198"),
  process.env.MORTIS_HTTPS_DISPOSABLE === "1" ? "0.0.0.0" : "127.0.0.1",
);
