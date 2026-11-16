export type LogoutError =
  | "csrfInvalid"
  | "forbidden"
  | "unauthenticated"
  | "rateLimited"
  | "unavailable"
  | "unexpected";
export class LogoutFailure extends Error {
  readonly kind: LogoutError;
  constructor(kind: LogoutError) {
    super(kind);
    this.kind = kind;
  }
}

export async function requestLogout(
  token: string | null,
  signal?: AbortSignal,
) {
  if (!token?.trim()) throw new LogoutFailure("csrfInvalid");
  let response: Response;
  try {
    response = await fetch("/auth/logout", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { "X-CSRF-TOKEN": token },
      signal,
    });
  } catch {
    throw new LogoutFailure("unavailable");
  }
  if (response.status === 204) return;
  const value: unknown = await response.json().catch(() => null);
  const code =
    value && typeof value === "object" && "code" in value ? value.code : null;
  throw new LogoutFailure(
    response.status === 401
      ? "unauthenticated"
      : response.status === 403
        ? code === "csrf_invalid"
          ? "csrfInvalid"
          : "forbidden"
        : response.status === 429
          ? "rateLimited"
          : response.status >= 500
            ? "unavailable"
            : "unexpected",
  );
}

/** A failed logout is never success. Only an independent session check may clear UI. */
export async function logoutAndVerify(
  token: string | null,
  signal?: AbortSignal,
): Promise<"logout" | "expired"> {
  try {
    await requestLogout(token, signal);
    return "logout";
  } catch (error) {
    if (!signal?.aborted) {
      try {
        const response = await fetch("/auth/me", {
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          signal,
        });
        if (response.status === 401) return "expired";
      } catch {
        /* Failure to verify expiration is not proof of logout. */
      }
    }
    throw error;
  }
}
