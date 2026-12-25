import { ApiError } from "./client.server.ts";

/** Reads a bounded multipart body, so an oversized upload never reaches the backend. */
export async function uploadForm(request: Request, maxFile: number) {
  const limit = maxFile + 65536;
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
