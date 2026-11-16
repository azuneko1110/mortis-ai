export const authExpiredEvent = "mortis:auth-expired";
export const csrfInvalidEvent = "mortis:csrf-invalid";
export function authExpired() {
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event(authExpiredEvent));
}
export function inspectAuthResponse(response: Response) {
  if (
    response.status === 401 &&
    response.headers.get("X-Mortis-Auth") === "expired"
  )
    authExpired();
  return response;
}
export async function resourceFetch(path: string, options?: RequestInit) {
  const response = await fetch(path, {
    ...options,
    credentials: "same-origin",
    redirect: "error",
  });
  // A completed response can race account disposal; never signal the new account.
  if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
  inspectAuthResponse(response);
  if (response.status === 403) {
    const value: unknown = await response
      .clone()
      .json()
      .catch(() => null);
    if (
      value &&
      typeof value === "object" &&
      "error" in value &&
      value.error &&
      typeof value.error === "object" &&
      "kind" in value.error &&
      value.error.kind === "csrfInvalid" &&
      typeof window !== "undefined" &&
      !options?.signal?.aborted
    )
      window.dispatchEvent(new Event(csrfInvalidEvent));
  }
  return response;
}
