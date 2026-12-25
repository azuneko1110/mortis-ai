import { binaryHeaders } from "../auth/binary.server.ts";
import { featureRoute } from "../auth/feature.server.ts";
import {
  portraitSlots,
  type PortraitSlot,
} from "../../features/portraits/model.ts";
import { ApiError } from "./client.server.ts";
import { isId } from "./models.ts";

export function portraitIdentifiers(params: {
  characterId?: string;
  expression?: string;
}) {
  if (
    !isId(params.characterId) ||
    !portraitSlots.includes(params.expression as PortraitSlot)
  )
    throw new ApiError("notFound", 404);
  return { id: params.characterId, slot: params.expression as PortraitSlot };
}

/** Streams one portrait below `base`, which decides who may see it. */
export function portraitResponse(
  request: Request,
  base: "/api/v1/characters" | "/api/v1/public-characters",
  params: { characterId?: string; expression?: string },
) {
  return featureRoute(
    request,
    async (client) => {
      const { id, slot } = portraitIdentifiers(params);
      const avatar =
        new URL(request.url).searchParams.get("variant") === "avatar";
      const response = await client.raw(
        `${base}/${id}/portraits/${slot}${avatar ? "?variant=avatar" : ""}`,
        {
          headers: request.headers.has("If-None-Match")
            ? { "If-None-Match": request.headers.get("If-None-Match")! }
            : {},
        },
      );
      const headers = binaryHeaders(
        response,
        "private, no-cache, must-revalidate",
      );
      if (response.status === 304)
        return new Response(null, { status: 304, headers });
      if (response.headers.get("Content-Type")?.split(";")[0] !== "image/png") {
        await response.body?.cancel();
        throw new ApiError("unexpected", 502);
      }
      return new Response(response.body, { status: response.status, headers });
    },
    (error) => ({ error }),
    { visitors: base === "/api/v1/public-characters" },
  );
}
