import type { UiError } from "../../lib/api/types";
import { eventErrors, object } from "./model.ts";

const kinds = new Set<string>([
  ...Object.values(eventErrors),
  "unauthenticated",
  "forbidden",
  "csrfInvalid",
  "network",
  "timeout",
  "unavailable",
  "unexpected",
  "validation",
  "notFound",
  "busy",
  "rateLimited",
]);

/** Preserve the existing BFF error envelope; only transport failures imply network. */
export function eventResponseError(
  status: number,
  value: unknown,
): UiError | null {
  if (
    object(value) &&
    object(value.error) &&
    typeof value.error.kind === "string" &&
    kinds.has(value.error.kind)
  )
    return { kind: value.error.kind as UiError["kind"] };
  if (status === 401) return { kind: "unauthenticated" };
  if (status === 403) return { kind: "forbidden" };
  if (status === 503) return { kind: "unavailable" };
  if (status < 200 || status >= 300 || !object(value) || value.error)
    return { kind: "unexpected" };
  return null;
}
