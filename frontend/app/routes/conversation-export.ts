import type { Route } from "./+types/conversation-export";
import { isId } from "~/lib/api/models";
export async function loader({ request, params }: Route.LoaderArgs) {
  const format = new URL(request.url).searchParams.get("format");
  const headers = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (
    !isId(params.conversationId) ||
    !["markdown", "json"].includes(format ?? "")
  )
    return new Response(null, { status: 400, headers });
  try {
    const base = process.env.BACKEND_API_URL ?? "http://127.0.0.1:8080";
    const response = await fetch(
      new URL(
        `/api/v1/conversations/${params.conversationId}/export?format=${format}`,
        base,
      ),
      {
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(60000)]),
        redirect: "error",
        headers: { "Accept-Encoding": "identity" },
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      return new Response(null, { status: response.status, headers });
    }
    const expected = format === "json" ? "application/json" : "text/markdown";
    const length = Number(response.headers.get("content-length"));
    if (
      response.headers.get("content-type")?.split(";")[0] !== expected ||
      !Number.isSafeInteger(length) ||
      length < 1 ||
      length > 64 * 1024 * 1024
    ) {
      await response.body?.cancel();
      return new Response(null, { status: 502, headers });
    }
    return new Response(response.body, {
      headers: {
        ...headers,
        "Content-Type": `${expected};charset=UTF-8`,
        "Content-Length": String(length),
        "X-Export-Bytes": String(length),
        "Content-Disposition": `attachment; filename="mortis-conversation-${params.conversationId}.${format === "json" ? "json" : "md"}"`,
      },
    });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
