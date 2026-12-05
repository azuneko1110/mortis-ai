import type { Route } from "./+types/conversation-window";
import { featureRoute } from "~/lib/auth/feature.server";
import { archiveApi } from "~/lib/api/chat-archive.server";
import { ApiError } from "~/lib/api/client.server";
import { optionalPortraits } from "~/lib/api/portraits.server";
import { isId } from "~/lib/api/models";

export async function loader({ request, params }: Route.LoaderArgs) {
  return featureRoute(
    request,
    async (client) => {
      if (!isId(params.conversationId)) throw new ApiError("notFound", 404);
      const character = new URL(request.url).searchParams.get("portraits");
      if (character && !isId(character)) throw new ApiError("validation", 400);
      const [window, portraits] = await Promise.all([
        archiveApi.window(
          params.conversationId,
          new URLSearchParams(),
          request.signal,
          client,
        ),
        character
          ? optionalPortraits(character, request.signal, client)
          : undefined,
      ]);
      return Response.json({ ...window, portraits });
    },
    (error) => ({ error }),
  );
}
