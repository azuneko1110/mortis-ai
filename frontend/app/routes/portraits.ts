import type { Route } from "./+types/portraits";
import { isId } from "~/lib/api/models";
import { portraitsApi } from "~/lib/api/portraits.server";
import { ApiError, safeError } from "~/lib/api/client.server";
import {
  portraitSlots,
  validUpload,
  type PortraitSlot,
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
  try {
    const { id, slot } = identifiers(params),
      base = process.env.BACKEND_API_URL ?? "http://127.0.0.1:8080";
    const response = await fetch(
      new URL(`/api/v1/characters/${id}/portraits/${slot}`, base),
      {
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
        redirect: "error",
        headers: request.headers.has("If-None-Match")
          ? { "If-None-Match": request.headers.get("If-None-Match")! }
          : {},
      },
    );
    if (response.status === 304)
      return new Response(null, {
        status: 304,
        headers: {
          ETag: response.headers.get("etag") ?? "",
          "Cache-Control": "no-cache, must-revalidate",
        },
      });
    if (
      !response.ok ||
      response.headers.get("content-type")?.split(";")[0] !== "image/png"
    ) {
      await response.body?.cancel();
      return new Response(null, {
        status: 404,
        headers: { "Cache-Control": "no-store" },
      });
    }
    return new Response(response.body, {
      headers: {
        "Content-Type": "image/png",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-cache, must-revalidate",
        ETag: response.headers.get("etag") ?? "",
      },
    });
  } catch {
    return new Response(null, {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  }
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
  try {
    const { id, slot } = identifiers(params);
    if (request.method !== "POST") throw new ApiError("validation", 405);
    if (
      request.headers.get("content-type")?.startsWith("multipart/form-data")
    ) {
      const form = await uploadForm(request);
      const file = form.get("file");
      if (!(file instanceof File) || !validUpload(file))
        throw new ApiError("validation", 400);
      await portraitsApi.upload(id, slot, file, request.signal);
    } else {
      const form = await uploadForm(request, 256);
      if (form.get("intent") === "delete")
        await portraitsApi.delete(id, slot, request.signal);
      else if (
        form.get("intent") === "settings" &&
        ["true", "false"].includes(String(form.get("enabled") ?? ""))
      )
        await portraitsApi.settings(
          id,
          form.get("enabled") === "true",
          request.signal,
        );
      else throw new ApiError("validation", 400);
    }
    return { ok: true as const, error: null, revision: crypto.randomUUID() };
  } catch (error) {
    return { ok: false as const, error: safeError(error), revision: null };
  }
}
