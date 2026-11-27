import type { Route } from "./+types/character-reset-preview";
import { featureRoute } from "~/lib/auth/feature.server";
import { stateApi } from "~/lib/api/character-state.server";
import { memoriesApi } from "~/lib/api/memories.server";
import { conversationsApi } from "~/lib/api/conversations.server";
import { ApiError } from "~/lib/api/client.server";
import { isId } from "~/lib/api/models";

export function loader({ request, params }: Route.LoaderArgs) {
  return featureRoute(
    request,
    async (client) => {
      const id = params.characterId;
      if (!isId(id)) throw new ApiError("validation", 400);
      const [state, memories, conversations] = await Promise.all([
        stateApi.get(id, request.signal, client),
        memoriesApi.list(id, request.signal, client),
        conversationsApi.list(request.signal, client),
      ]);
      return Response.json({
        characterId: id,
        memories: memories.length,
        conversations: conversations.filter((chat) => chat.characterId === id)
          .length,
        versions: {
          relationshipVersion: state.relationship.version,
          emotionVersion: state.emotion.version,
          settingsVersion: state.settings.version,
        },
      });
    },
    (error) => ({ error }),
  );
}
