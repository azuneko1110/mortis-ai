import type { Route } from "./+types/conversation-export";
import { isId } from "~/lib/api/models";
import { ApiError } from "~/lib/api/client.server";
import { featureRoute } from "~/lib/auth/feature.server";
import { binaryHeaders } from "~/lib/auth/binary.server";
export async function loader({ request, params }: Route.LoaderArgs) {
  return featureRoute(
    request,
    async (client) => {
      const format = new URL(request.url).searchParams.get("format");
      if (
        !isId(params.conversationId) ||
        !["markdown", "json"].includes(format ?? "")
      )
        throw new ApiError("validation", 400);
      const response = await client.raw(
        `/api/v1/conversations/${params.conversationId}/export?format=${format}`,
        { timeout: 60000, headers: { "Accept-Encoding": "identity" } },
      );
      const expected = format === "json" ? "application/json" : "text/markdown";
      const length = Number(response.headers.get("Content-Length"));
      if (
        response.headers.get("Content-Type")?.split(";")[0] !== expected ||
        !Number.isSafeInteger(length) ||
        length < 1 ||
        length > 64 * 1024 * 1024 ||
        response.status !== 200
      ) {
        await response.body?.cancel();
        throw new ApiError("unexpected", 502);
      }
      const headers = binaryHeaders(response, "no-store");
      headers.set("Cache-Control", "no-store");
      headers.set("X-Export-Bytes", String(length));
      if (!headers.has("Content-Disposition"))
        headers.set(
          "Content-Disposition",
          `attachment; filename="mortis-conversation-${params.conversationId}.${format === "json" ? "json" : "md"}"`,
        );
      return new Response(response.body, { headers });
    },
    (error) => ({ error }),
  );
}
