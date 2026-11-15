import type { Route } from "./+types/chat-search";
import { archiveApi } from "~/lib/api/chat-archive.server";
import { safeError } from "~/lib/api/client.server";
export async function loader({ request }: Route.LoaderArgs) {
  try {
    const input = new URL(request.url).searchParams,
      params = new URLSearchParams();
    for (const key of ["q", "scope", "conversationId", "limit", "cursor"]) {
      const value = input.get(key);
      if (value !== null) params.set(key, value);
    }
    return Response.json(
      { ...(await archiveApi.search(params, request.signal)), error: null },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { results: [], nextCursor: null, error: safeError(error) },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
}
