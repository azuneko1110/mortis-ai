import type { Route } from "./+types/generate";
import { isId } from "~/lib/api/models";
import { generationCode } from "~/features/chat/streaming/generation";
export async function action({ request }: Route.ActionArgs) {
  let input: unknown;
  try {
    const text = await request.text();
    if (text.length > 100000)
      return Response.json({ code: "validation" }, { status: 400 });
    input = JSON.parse(text);
  } catch {
    return Response.json({ code: "validation" }, { status: 400 });
  }
  if (
    !input ||
    typeof input !== "object" ||
    !("conversationId" in input) ||
    !isId(input.conversationId) ||
    !("requestId" in input) ||
    !isId(input.requestId)
  )
    return Response.json({ code: "validation" }, { status: 400 });
  const { conversationId, requestId } = input;
  const base = process.env.BACKEND_API_URL ?? "http://127.0.0.1:8080";
  const path = `${base.replace(/\/$/, "")}/api/v1/conversations/${conversationId}`;
  const cancel = async () => {
    try {
      await fetch(`${path}/generations/${requestId}`, {
        method: "DELETE",
        signal: AbortSignal.timeout(4000),
      });
    } catch {
      console.warn("Generation cancellation could not be confirmed");
    }
  };
  if (request.method === "DELETE") {
    await cancel();
    return new Response(null, { status: 204 });
  }
  if (
    !("content" in input) ||
    typeof input.content !== "string" ||
    !input.content.trim() ||
    input.content.length > 16000
  )
    return Response.json({ code: "validation" }, { status: 400 });
  const controller = new AbortController();
  const signal = AbortSignal.any([
    request.signal,
    controller.signal,
    AbortSignal.timeout(200000),
  ]);
  const abort = () => {
    controller.abort();
    void cancel();
  };
  request.signal.addEventListener("abort", abort, { once: true });
  try {
    const backend = await fetch(`${path}/generate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({ requestId, content: input.content }),
      signal,
      redirect: "error",
    });
    if (!backend.ok) {
      request.signal.removeEventListener("abort", abort);
      const problem: unknown = await backend.json().catch(() => null);
      const code =
        problem &&
        typeof problem === "object" &&
        "code" in problem &&
        typeof problem.code === "string" &&
        problem.code.startsWith("generation_")
          ? generationCode(problem.code.replace(/^generation_/, ""))
          : backend.status === 404
            ? "notFound"
            : backend.status === 400
              ? "validation"
              : "unavailable";
      return Response.json({ code }, { status: backend.status });
    }
    if (
      !backend.body ||
      !backend.headers.get("content-type")?.includes("text/event-stream")
    )
      throw Error("Invalid backend stream");
    const reader = backend.body.getReader();
    const body = new ReadableStream<Uint8Array>({
      async pull(target) {
        try {
          const chunk = await reader.read();
          if (chunk.done) {
            request.signal.removeEventListener("abort", abort);
            target.close();
          } else target.enqueue(chunk.value);
        } catch {
          request.signal.removeEventListener("abort", abort);
          controller.abort();
          await cancel();
          target.error(new Error("Generation stream interrupted"));
        }
      },
      async cancel() {
        request.signal.removeEventListener("abort", abort);
        controller.abort();
        await reader.cancel().catch(() => {});
        await cancel();
      },
    });
    return new Response(body, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch {
    request.signal.removeEventListener("abort", abort);
    controller.abort();
    await cancel();
    return Response.json(
      { code: request.signal.aborted ? "cancelled" : "unavailable" },
      { status: 503 },
    );
  }
}
