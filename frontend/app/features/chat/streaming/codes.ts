import type { ErrorKind } from "../../../lib/api/types";
export const generationCodes = [
  "unauthenticated",
  "forbidden",
  "csrfInvalid",
  "configuration",
  "imagesDisabled",
  "authentication",
  "providerUnavailable",
  "quotaExceeded",
  "dailyLimit",
  "guestLimit",
  "modelUnavailable",
  "permissionDenied",
  "providerRequest",
  "rateLimited",
  "timeout",
  "network",
  "unavailable",
  "validation",
  "notFound",
  "busy",
  "interrupted",
  "unexpected",
  "cancelled",
  "stale",
  "outputLimit",
  "refused",
] as const;
export function generationCode(v: unknown): ErrorKind {
  return generationCodes.some((code) => code === v)
    ? (v as ErrorKind)
    : "unexpected";
}
