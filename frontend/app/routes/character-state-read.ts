import type { Route } from "./+types/character-state-read";
import { featureRoute } from "~/lib/auth/feature.server";
import { stateApi } from "~/lib/api/character-state.server";
import { ApiError } from "~/lib/api/client.server";
import { isId } from "~/lib/api/models";
export async function loader({ request, params }: Route.LoaderArgs) {
  return featureRoute(
    request,
    async (client) => {
      if (!isId(params.characterId)) throw new ApiError("notFound", 404);
      return Response.json({
        state: await stateApi.get(params.characterId, request.signal, client),
      });
    },
    (error) => ({ error }),
  );
}
