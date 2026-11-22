import { binaryHeaders } from "~/lib/auth/binary.server";
import { featureRoute } from "~/lib/auth/feature.server";
import type { Route } from "./+types/portraits";
import { isId } from "~/lib/api/models";
import { portraitsApi } from "~/lib/api/portraits.server";
import { ApiError } from "~/lib/api/client.server";
import {
  portraitSlots,
  validUpload,
  type PortraitSlot,
  type Portrait,
} from "~/features/portraits/model";
function identifiers(params: Route.LoaderArgs["params"]) {
  if (
    !isId(params.characterId) ||
    !portraitSlots.includes(params.expression as PortraitSlot)
  )
    throw new ApiError("notFound", 404);
  return { id: params.characterId, slot: params.expression as PortraitSlot };
}
export async function loader({ params, request }: Route.LoaderArgs) {
  return featureRoute(
    request,
    async (client) => {
      const { id, slot } = identifiers(params);
      const avatar =
        new URL(request.url).searchParams.get("variant") === "avatar";
      const response = await client.raw(
        `/api/v1/characters/${id}/portraits/${slot}${avatar ? "?variant=avatar" : ""}`,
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
  );
}
async function uploadForm(request: Request, limit = 5 * 1024 * 1024 + 65536) {
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError("validation", 400);
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new ApiError("validation", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new Response(bytes, {
    headers: { "Content-Type": request.headers.get("Content-Type") ?? "" },
  }).formData();
}
export async function action({ params, request }: Route.ActionArgs) {
  return featureRoute(
    request,
    async (client, csrf) => {
      const { id, slot } = identifiers(params);
      if (request.method !== "POST") throw new ApiError("validation", 405);
      let savedPortrait: Portrait | null = null;
      if (
        request.headers.get("content-type")?.startsWith("multipart/form-data")
      ) {
        const form = await uploadForm(request);
        csrf(form.get("_csrf"));
        const file = form.get("file");
        if (!(file instanceof File) || !validUpload(file))
          throw new ApiError("validation", 400);
        savedPortrait = await portraitsApi.upload(
          id,
          slot,
          file,
          request.signal,
          client,
        );
      } else {
        const form = await uploadForm(request, 512);
        csrf(form.get("_csrf"));
        if (form.get("intent") === "delete") {
          // A retry can arrive after a successful removal whose response was lost.
          // Check the owned character's catalog before declaring the slot empty.
          if (
            slot !== "DEFAULT" ||
            (await portraitsApi.get(id, request.signal, client)).portraits.some(
              (p) => p.expression === slot,
            )
          )
            await portraitsApi.delete(id, slot, request.signal, client);
        } else if (
          form.get("intent") === "settings" &&
          ["true", "false"].includes(String(form.get("enabled") ?? ""))
        )
          await portraitsApi.settings(
            id,
            form.get("enabled") === "true",
            request.signal,
            client,
          );
        else throw new ApiError("validation", 400);
      }
      return {
        ok: true as const,
        error: null,
        revision: crypto.randomUUID(),
        portrait: savedPortrait,
      };
    },
    (error) => ({ ok: false as const, error, revision: null }),
  );
}
