import type { Route } from "./+types/chat-search";
import { archiveApi } from "~/lib/api/chat-archive.server";
import { featureRoute } from "~/lib/auth/feature.server";
export async function loader({ request }: Route.LoaderArgs) {
  return featureRoute(
    request,
    async (client) => {
      const input = new URL(request.url).searchParams,
        params = new URLSearchParams();
      for (const key of ["q", "scope", "conversationId", "limit", "cursor"]) {
        const value = input.get(key);
        if (value !== null) params.set(key, value);
      }
      return Response.json(
        {
          ...(await archiveApi.search(params, request.signal, client)),
          error: null,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    },
    (error) => ({ error }),
  );
}
