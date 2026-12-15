import type { Route } from "./+types/navigation";
import { featureRoute } from "~/lib/auth/feature.server";
import { ApiError } from "~/lib/api/client.server";
import { cards, chats } from "~/lib/api/navigation";

export function loader({ request, params }: Route.LoaderArgs) {
  return featureRoute(
    request,
    async (client) => {
      const cursor = new URL(request.url).searchParams.get("cursor");
      if (!cursor || cursor.length > 80) throw new ApiError("validation", 400);
      const query = "?" + new URLSearchParams({ cursor });
      const options = { signal: request.signal };
      if (params.kind === "characters")
        return Response.json(
          await client.request(
            "/api/v1/navigation/characters" + query,
            cards,
            options,
          ),
        );
      if (params.kind === "conversations")
        return Response.json(
          await client.request(
            "/api/v1/navigation/conversations" + query,
            chats,
            options,
          ),
        );
      throw new ApiError("notFound", 404);
    },
    (error) => ({ error }),
  );
}
