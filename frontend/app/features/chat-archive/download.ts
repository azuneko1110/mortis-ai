import { maxExportBytes } from "./model.ts";
export async function exportBlob(
  response: Response,
  format: "markdown" | "json",
) {
  const type = format === "json" ? "application/json" : "text/markdown";
  const length = Number(
    response.headers.get("x-export-bytes") ??
      response.headers.get("content-length"),
  );
  if (
    !response.ok ||
    response.headers.get("content-type")?.split(";")[0] !== type ||
    !Number.isSafeInteger(length) ||
    length < 1 ||
    length > maxExportBytes
  ) {
    await response.body?.cancel();
    throw new Error("Export failed");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Export failed");
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxExportBytes || size > length) {
        await reader.cancel();
        throw new Error("Export too large");
      }
      chunks.push(new Uint8Array(value));
    }
    if (size !== length) throw new Error("Incomplete export");
    return new Blob(chunks, { type: `${type};charset=UTF-8` });
  } finally {
    reader.releaseLock();
  }
}
