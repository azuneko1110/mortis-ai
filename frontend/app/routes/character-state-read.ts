import type { Route } from "./+types/character-state-read";
import { featureRoute } from "~/lib/auth/feature.server";
import { stateApi } from "~/lib/api/character-state.server";
import { ApiError } from "~/lib/api/client.server";
import { isId } from "~/lib/api/models";
import {
  offerResponses,
  type OfferResponse,
} from "~/features/character-state/model";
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

/** The chat's answer to a character confession; the reply is the confirmed state. */
export async function action({ request, params }: Route.ActionArgs) {
  return featureRoute(
    request,
    async (client) => {
      if (!isId(params.characterId)) throw new ApiError("notFound", 404);
      const body: unknown = await request.json().catch(() => null);
      const input = body as { offerId?: unknown; response?: unknown } | null;
      if (
        !input ||
        !isId(input.offerId) ||
        !offerResponses.includes(input.response as OfferResponse)
      )
        throw new ApiError("validation", 400);
      return Response.json({
        state: await stateApi.respondToOffer(
          params.characterId,
          {
            offerId: input.offerId,
            response: input.response as OfferResponse,
          },
          request.signal,
          client,
        ),
      });
    },
    (error) => ({ error }),
  );
}
