import type { Route } from "./+types/character-events";
import { featureRoute } from "~/lib/auth/feature.server";
import { ApiError } from "~/lib/api/client.server";
import { isId } from "~/lib/api/models";
import { eventsApi } from "~/lib/api/character-events.server";
import { stateApi } from "~/lib/api/character-state.server";
import { identifier, operation } from "~/features/character-events/model";
export async function loader({ request, params }: Route.LoaderArgs) {
  return featureRoute(
    request,
    async (client) => {
      if (!isId(params.characterId)) throw new ApiError("notFound", 404);
      const query = new URL(request.url).searchParams;
      if (query.has("eventId")) {
        const id = query.get("eventId");
        if (!identifier(id)) throw new ApiError("validation", 400);
        return Response.json({
          detail: await eventsApi.get(
            params.characterId,
            id,
            request.signal,
            client,
          ),
        });
      }
      if (query.has("state"))
        return Response.json({
          state: await stateApi.get(params.characterId, request.signal, client),
        });
      const events = await eventsApi.list(
        params.characterId,
        request.signal,
        client,
      );
      const invitation = await eventsApi.pendingInvitation(
        params.characterId,
        request.signal,
        client,
      );
      return Response.json({ events, invitation });
    },
    (error) => ({ error }),
  );
}
export async function action({ request, params }: Route.ActionArgs) {
  return featureRoute(
    request,
    async (client) => {
      if (request.method !== "POST" || !isId(params.characterId))
        throw new ApiError("validation", 400);
      // Bound the browser payload before parsing; only operation identity is accepted.
      const reader = request.body?.getReader();
      if (!reader) throw new ApiError("validation", 400);
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.length;
          if (length > 2048) {
            await reader.cancel();
            throw new ApiError("validation", 413);
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      let input;
      let dismissalId: string | undefined;
      try {
        const raw = JSON.parse(new TextDecoder().decode(bytes));
        if (
          Object.keys(raw).some(
            (key) =>
              ![
                "eventId",
                "definitionVersion",
                "epoch",
                "attemptId",
                "choiceId",
                "invitationId",
                "intent",
              ].includes(key),
          )
        )
          throw new Error();
        if (raw.intent === "dismissInvitation") {
          if (
            !isId(raw.invitationId) ||
            Object.keys(raw).some(
              (key) => !["intent", "invitationId"].includes(key),
            )
          )
            throw new Error();
          dismissalId = raw.invitationId;
        } else {
          if (raw.intent !== undefined) throw new Error();
          input = operation(raw);
        }
      } catch {
        throw new ApiError("validation", 400);
      }
      if (dismissalId)
        return Response.json({
          invitation: await eventsApi.dismissInvitation(
            params.characterId,
            dismissalId,
            request.signal,
            client,
          ),
        });
      if (!input) throw new ApiError("validation", 400);
      const result = await eventsApi.submit(
        params.characterId,
        input,
        request.signal,
        client,
      );
      return Response.json(
        input.choiceId === undefined
          ? { detail: result }
          : { resolution: result },
      );
    },
    (error) => ({ error }),
  );
}
