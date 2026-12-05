import { binaryHeaders } from "../auth/binary.server.ts";
import { featureRoute } from "../auth/feature.server.ts";
import { ApiError } from "./client.server.ts";
import { chatImage, empty, isId } from "./models.ts";
import { maxImageUpload } from "../../features/chat/images.ts";

const base = (conversationId: string) =>
  `/api/v1/conversations/${conversationId}/images`;

/** Reads a bounded multipart body, so an oversized upload never reaches the backend. */
async function uploadForm(request: Request) {
  const limit = maxImageUpload + 65536;
  const declared = Number(request.headers.get("Content-Length") ?? 0);
  if (declared > limit) throw new ApiError("validation", 413);
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError("validation", 400);
  const chunks: Uint8Array[] = [];
  let size = 0;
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
  try {
    return await new Response(bytes, {
      headers: { "Content-Type": request.headers.get("Content-Type") ?? "" },
    }).formData();
  } catch {
    throw new ApiError("validation", 400);
  }
}

/** POST: uploads one image to a conversation and returns its metadata. */
export function chatImageUpload(request: Request, conversationId: unknown) {
  return featureRoute(
    request,
    async (client) => {
      if (request.method !== "POST") throw new ApiError("validation", 405);
      if (!isId(conversationId)) throw new ApiError("notFound", 404);
      if (
        !request.headers.get("Content-Type")?.startsWith("multipart/form-data")
      )
        throw new ApiError("validation", 415);
      const form = await uploadForm(request);
      const file = form.get("file");
      if (
        !(file instanceof File) ||
        file.size < 1 ||
        file.size > maxImageUpload
      )
        throw new ApiError("validation", 400);
      const upload = new FormData();
      upload.set("file", file);
      const image = await client.request(base(conversationId), chatImage, {
        method: "POST",
        form: upload,
        signal: request.signal,
        timeout: 30000,
        expectedStatus: 201,
      });
      return { ok: true as const, image };
    },
    (error) => ({ ok: false as const, error }),
  );
}

/** GET streams one image (or its thumbnail); DELETE removes an image that was not sent. */
export function chatImageResource(
  request: Request,
  conversationId: unknown,
  imageId: unknown,
) {
  return featureRoute(
    request,
    async (client) => {
      if (!isId(conversationId) || !isId(imageId))
        throw new ApiError("notFound", 404);
      const path = `${base(conversationId)}/${imageId}`;
      if (request.method === "DELETE") {
        await client.request(path, empty, {
          method: "DELETE",
          signal: request.signal,
          expectedStatus: 204,
        });
        return new Response(null, { status: 204 });
      }
      if (request.method !== "GET") throw new ApiError("validation", 405);
      const thumbnail =
        new URL(request.url).searchParams.get("variant") === "thumbnail";
      const response = await client.raw(
        `${path}${thumbnail ? "?variant=thumbnail" : ""}`,
        {
          headers: request.headers.has("If-None-Match")
            ? { "If-None-Match": request.headers.get("If-None-Match")! }
            : {},
          signal: request.signal,
        },
      );
      const headers = binaryHeaders(
        response,
        "private, no-cache, must-revalidate",
      );
      headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
      if (response.status === 304)
        return new Response(null, { status: 304, headers });
      const type = response.headers.get("Content-Type")?.split(";")[0].trim();
      if (
        response.status !== 200 ||
        !(type === "image/jpeg" || type === "image/png")
      ) {
        await response.body?.cancel();
        throw new ApiError("unexpected", 502);
      }
      return new Response(response.body, { status: 200, headers });
    },
    (error) => ({ error }),
  );
}
