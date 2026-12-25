import { binaryHeaders } from "../auth/binary.server.ts";
import { featureRoute } from "../auth/feature.server.ts";
import { ApiError, type ApiClient } from "./client.server.ts";
import { empty, isId } from "./models.ts";
import { uploadForm } from "./upload-form.server.ts";
import {
  galleryImage,
  galleryPage,
  galleryTypes,
  maxGalleryUpload,
} from "../../features/gallery/model.ts";

const base = "/api/v1/gallery";

export function loadGallery(
  client: ApiClient,
  query: Record<string, string>,
  signal: AbortSignal,
) {
  const search = new URLSearchParams(query).toString();
  return client.request(`${base}${search ? `?${search}` : ""}`, galleryPage, {
    signal,
  });
}

/** GET: one further page of images. POST: uploads one image and returns its metadata. */
export function galleryCollection(request: Request) {
  return featureRoute(
    request,
    async (client) => {
      if (request.method === "GET") {
        const cursor = new URL(request.url).searchParams.get("cursor");
        if (!cursor || cursor.length > 80)
          throw new ApiError("validation", 400);
        return Response.json(
          await loadGallery(client, { cursor }, request.signal),
        );
      }
      if (request.method !== "POST") throw new ApiError("validation", 405);
      if (
        !request.headers.get("Content-Type")?.startsWith("multipart/form-data")
      )
        throw new ApiError("validation", 415);
      const file = (await uploadForm(request, maxGalleryUpload)).get("file");
      if (
        !(file instanceof File) ||
        file.size < 1 ||
        file.size > maxGalleryUpload
      )
        throw new ApiError("validation", 400);
      const form = new FormData();
      form.set("file", file);
      const image = await client.request(base, galleryImage, {
        method: "POST",
        form,
        signal: request.signal,
        timeout: 60000,
        expectedStatus: 201,
      });
      return Response.json({ image });
    },
    (error) => ({ error }),
    { visitors: request.method === "GET" },
  );
}

/** GET streams one image or its thumbnail; DELETE removes it. */
export function galleryResource(request: Request, imageId: unknown) {
  return featureRoute(
    request,
    async (client) => {
      if (!isId(imageId)) throw new ApiError("notFound", 404);
      const path = `${base}/${imageId}`;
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
      const match = request.headers.get("If-None-Match");
      const response = await client.raw(
        `${path}${thumbnail ? "?variant=thumbnail" : ""}`,
        {
          headers: match ? { "If-None-Match": match } : {},
          signal: request.signal,
          timeout: 60000,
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
      if (response.status !== 200 || !type || !galleryTypes.includes(type)) {
        await response.body?.cancel();
        throw new ApiError("unexpected", 502);
      }
      return new Response(response.body, { status: 200, headers });
    },
    (error) => ({ error }),
    { visitors: request.method === "GET" },
  );
}
