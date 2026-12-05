import { ApiError } from "./client.server.ts";
import { isId } from "./models.ts";
import { featureRoute } from "../auth/feature.server.ts";

async function inputBody(request: Request): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError("validation", 400);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 100000) {
        await reader.cancel();
        throw new ApiError("validation", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new ApiError("validation", 400);
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ApiError("validation", 400);
  return value as Record<string, unknown>;
}

export function generationAction(request: Request) {
  return featureRoute(
    request,
    async (client) => {
      if (!["POST", "DELETE"].includes(request.method))
        throw new ApiError("validation", 405);
      const input = await inputBody(request);
      if (!isId(input.conversationId) || !isId(input.requestId))
        throw new ApiError("validation", 400);
      const path = `/api/v1/conversations/${input.conversationId}`;
      if (request.method === "DELETE") {
        await client.request(
          `${path}/generations/${input.requestId}`,
          () => null,
          { method: "DELETE", expectedStatus: 204, timeout: 5000 },
        );
        return new Response(null, { status: 204 });
      }
      const imageIds = input.imageIds ?? [];
      if (
        !Array.isArray(imageIds) ||
        imageIds.length > 4 ||
        !imageIds.every(isId) ||
        new Set(imageIds).size !== imageIds.length
      )
        throw new ApiError("validation", 400);
      if (
        typeof input.content !== "string" ||
        (!input.content.trim() && imageIds.length === 0) ||
        input.content.length > 16000 ||
        (input.confession !== undefined &&
          typeof input.confession !== "boolean") ||
        (input.confession === true && imageIds.length > 0)
      )
        throw new ApiError("validation", 400);
      const controller = new AbortController();
      const backend = await client.raw(`${path}/generate`, {
        method: "POST",
        body: {
          requestId: input.requestId,
          content: input.content,
          ...(input.confession === true ? { confession: true } : {}),
          ...(imageIds.length > 0 ? { imageIds } : {}),
        },
        headers: { Accept: "text/event-stream" },
        timeout: 200000,
        signal: controller.signal,
        expectedStatus: 200,
      });
      if (
        !backend.body ||
        backend.headers.get("Content-Type")?.split(";")[0].trim() !==
          "text/event-stream"
      ) {
        controller.abort();
        await backend.body?.cancel().catch(() => {});
        throw new ApiError("unexpected", 502);
      }
      const reader = backend.body.getReader();
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        request.signal.removeEventListener("abort", abort);
        reader.releaseLock();
      };
      // Disconnect only aborts this reader. Never send a late DELETE with an invalidated session.
      const abort = () => {
        controller.abort();
        void reader.cancel().catch(() => {});
      };
      request.signal.addEventListener("abort", abort, { once: true });
      if (request.signal.aborted) abort();
      const body = new ReadableStream<Uint8Array>({
        async pull(target) {
          try {
            const chunk = await reader.read();
            if (chunk.done) {
              finish();
              target.close();
            } else target.enqueue(chunk.value);
          } catch {
            controller.abort();
            await reader.cancel().catch(() => {});
            finish();
            target.error(new Error("Generation stream interrupted"));
          }
        },
        async cancel() {
          controller.abort();
          await reader.cancel().catch(() => {});
          finish();
        },
      });
      const headers = new Headers({
        "Content-Type": backend.headers.get("Content-Type")!,
        "Cache-Control": "private, no-store, no-transform",
        "X-Accel-Buffering": "no",
      });
      for (const name of ["Content-Language", "Vary"]) {
        const value = backend.headers.get(name);
        if (value) headers.set(name, value);
      }
      return new Response(body, { headers });
    },
    (error) => ({ code: error.kind }),
  );
}
