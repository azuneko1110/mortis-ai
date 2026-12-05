import type { ChatImage } from "./types/chat";
import type { ErrorKind } from "../../lib/api/types";

/** Backend upload limit, also enforced by the resource route. */
export const maxImageUpload = 5 * 1024 * 1024;
export const maxImagesPerMessage = 4;
export const acceptedImageTypes = ["image/png", "image/jpeg", "image/webp"];
/** The backend stores at most 1568 px; a little headroom keeps its resampling the only lossy step. */
const clientEdge = 2048;

export const imageUrl = (
  conversationId: string,
  imageId: string,
  thumbnail = false,
) =>
  `/resources/conversations/${encodeURIComponent(conversationId)}/images/${encodeURIComponent(imageId)}${thumbnail ? "?variant=thumbnail" : ""}`;

export class ImageUploadError extends Error {
  readonly kind: ErrorKind | "type" | "size";
  constructor(kind: ImageUploadError["kind"]) {
    super(kind);
    this.kind = kind;
  }
}

function canvasBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Applies the photo's EXIF orientation and shrinks large images in the browser, so phone photos upload quickly and
 * fit the limit. The server decodes and re-encodes again; this step only saves bandwidth.
 */
export async function prepareImage(file: File): Promise<File> {
  if (!acceptedImageTypes.includes(file.type))
    throw new ImageUploadError("type");
  if (
    typeof createImageBitmap !== "function" ||
    typeof document === "undefined"
  )
    return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new ImageUploadError("type");
  }
  try {
    const scale = Math.min(
      1,
      clientEdge / Math.max(bitmap.width, bitmap.height),
    );
    if (
      scale === 1 &&
      file.size <= maxImageUpload &&
      file.type !== "image/jpeg"
    )
      return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    // JPEG keeps photos small; formats that may be transparent try PNG first.
    let blob =
      file.type === "image/jpeg" ? null : await canvasBlob(canvas, "image/png");
    if (!blob || blob.size > maxImageUpload)
      blob = await canvasBlob(canvas, "image/jpeg", 0.9);
    if (!blob) return file;
    if (blob.size > maxImageUpload) throw new ImageUploadError("size");
    return new File([blob], file.name, { type: blob.type });
  } finally {
    bitmap.close();
  }
}

async function failure(response: Response): Promise<ImageUploadError> {
  const value: unknown = await response.json().catch(() => null);
  const kind =
    value &&
    typeof value === "object" &&
    "error" in value &&
    value.error &&
    typeof value.error === "object" &&
    "kind" in value.error &&
    typeof value.error.kind === "string"
      ? (value.error.kind as ErrorKind)
      : "unexpected";
  return new ImageUploadError(response.status === 413 ? "size" : kind);
}

export async function uploadImage(
  conversationId: string,
  file: File,
  csrfToken: string,
  signal: AbortSignal,
  fetcher: (path: string, init: RequestInit) => Promise<Response>,
): Promise<ChatImage> {
  if (file.size > maxImageUpload) throw new ImageUploadError("size");
  const form = new FormData();
  form.set("file", file);
  let response: Response;
  try {
    response = await fetcher(
      `/resources/conversations/${encodeURIComponent(conversationId)}/images`,
      {
        method: "POST",
        headers: { "X-CSRF-TOKEN": csrfToken },
        body: form,
        signal,
      },
    );
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ImageUploadError("network");
  }
  if (!response.ok) throw await failure(response);
  const value: unknown = await response.json().catch(() => null);
  if (
    !value ||
    typeof value !== "object" ||
    !("ok" in value) ||
    value.ok !== true ||
    !("image" in value)
  )
    throw new ImageUploadError("unexpected");
  return value.image as ChatImage;
}

/** Best effort: an unsent upload also expires on the server after an hour. */
export function discardImage(
  conversationId: string,
  imageId: string,
  csrfToken: string,
  fetcher: (path: string, init: RequestInit) => Promise<Response>,
) {
  void fetcher(imageUrl(conversationId, imageId), {
    method: "DELETE",
    headers: { "X-CSRF-TOKEN": csrfToken },
  }).catch(() => {});
}
