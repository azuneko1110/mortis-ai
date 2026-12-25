import { data } from "react-router";
import {
  ApiAuthError,
  ApiError,
  createApiClient,
  safeError,
  type ApiClient,
} from "../api/client.server.ts";
import type { UiError } from "../api/types";
import { user } from "./resources.server.ts";

/**
 * Resource/action boundary. Authentication failures are JSON/data, never redirects.
 * With `visitors`, the account check is left to the backend endpoint, which must be open to everyone.
 */
export async function featureRoute<T, E>(
  request: Request,
  run: (client: ApiClient, csrf: (token: unknown) => void) => Promise<T>,
  failure: (error: UiError) => E,
  { visitors = false } = {},
) {
  const transport = createApiClient(request);
  let token = request.headers.get("X-CSRF-TOKEN") ?? undefined;
  const tasks: Promise<unknown>[] = [];
  const errors: unknown[] = [];
  const track = <R>(promise: Promise<R>) => {
    tasks.push(promise);
    void promise.catch((error: unknown) => errors.push(error));
    return promise;
  };
  const client: ApiClient = {
    ...transport,
    request: (path, parse, options = {}) => {
      const method = (options.method ?? "GET").toUpperCase();
      if (!["GET", "HEAD", "OPTIONS"].includes(method) && !token?.trim())
        throw new ApiAuthError("csrfInvalid", 403);
      return track(
        transport.request(path, parse, { ...options, csrfToken: token }),
      );
    },
    raw: (path, options = {}) => {
      if (
        !["GET", "HEAD", "OPTIONS"].includes(
          (options.method ?? "GET").toUpperCase(),
        ) &&
        !token?.trim()
      )
        throw new ApiAuthError("csrfInvalid", 403);
      return track(transport.raw(path, { ...options, csrfToken: token }));
    },
  };
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    Vary: "Cookie, Accept-Language",
  });
  let value: T | E;
  let error: unknown;
  try {
    if (!visitors) {
      const account = await client.request("/api/auth/me", user, {
        expectedStatus: 200,
      });
      if (account.status !== "ACTIVE")
        throw new ApiAuthError("unauthenticated", 401);
    }
    value = await run(client, (submitted) => {
      if (!token && typeof submitted === "string") token = submitted;
    });
  } catch (caught) {
    error = caught;
  }
  await Promise.allSettled(tasks);
  error =
    errors.find(
      (caught) => caught instanceof ApiAuthError && caught.status === 401,
    ) ??
    errors.find((caught) => caught instanceof ApiAuthError) ??
    error;
  let status = 200;
  if (error !== undefined) {
    let ui: UiError;
    if (error instanceof ApiAuthError) {
      status = error.status;
      ui = { kind: error.kind };
      if (status === 401) headers.set("X-Mortis-Auth", "expired");
    } else {
      ui = safeError(error);
      status = error instanceof ApiError ? error.status : 500;
      if (["network", "timeout", "unavailable"].includes(ui.kind)) status = 503;
      if (error instanceof ApiError && error.retryAfter)
        headers.set("Retry-After", error.retryAfter);
    }
    value = failure(ui);
  }
  if (value! instanceof Response) {
    const merged = new Headers(headers);
    value.headers.forEach((content, name) => {
      if (name !== "set-cookie") merged.set(name, content);
    });
    for (const cookie of value.headers.getSetCookie())
      merged.append("Set-Cookie", cookie);
    return transport.respond(
      new Response(value.body, {
        status: value.status,
        statusText: value.statusText,
        headers: merged,
      }),
    );
  }
  return data(value! as Exclude<T, Response> | E, {
    status,
    headers: transport.responseHeaders(headers),
  });
}
