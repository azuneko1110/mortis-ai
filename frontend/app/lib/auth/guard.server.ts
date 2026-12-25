import { data, redirect } from "react-router";
import {
  ApiAuthError,
  ApiError,
  createApiClient,
  type ApiClient,
} from "../api/client.server.ts";
import { user, type AuthUser } from "./resources.server.ts";
import { safeReturnTo } from "./return-to.ts";

/** Each loader owns its check and transport, including parallel child loaders. */
export function protectedLoader<T>(
  request: Request,
  load: (client: ApiClient, account: AuthUser) => T | Promise<T>,
) {
  return visitorLoader(request, (client, account) => {
    if (!account) throw new ApiAuthError("unauthenticated", 401);
    return load(client, account);
  });
}

/** For pages open to everyone: visitors who are not signed in load with a null account. */
export async function visitorLoader<T>(
  request: Request,
  load: (client: ApiClient, account: AuthUser | null) => T | Promise<T>,
) {
  const transport = createApiClient(request);
  const tasks: Promise<unknown>[] = [];
  const failures: unknown[] = [];
  const client: ApiClient = {
    ...transport,
    request: (...args) => {
      const task = transport.request(...args);
      tasks.push(task);
      void task.catch((error: unknown) => failures.push(error));
      return task;
    },
  };
  const headers = {
    "Cache-Control": "private, no-store",
    Vary: "Cookie, Accept-Language",
  };
  let result: T;
  let failure: unknown;
  try {
    // Not tracked in failures: whether a missing session matters is up to load.
    const account = await transport
      .request("/api/auth/me", user, { expectedStatus: 200 })
      .catch((error: unknown) => {
        if (error instanceof ApiAuthError && error.status === 401) return null;
        throw error;
      });
    result = await load(client, account?.status === "ACTIVE" ? account : null);
  } catch (error) {
    failure = error;
  }
  // Promise.all can reject while siblings still run. Collect all cookies first.
  await Promise.allSettled(tasks);
  failure =
    failures.find(
      (error) => error instanceof ApiAuthError && error.status === 401,
    ) ??
    failures.find((error) => error instanceof ApiAuthError) ??
    failure;
  if (failure instanceof ApiAuthError) {
    if (failure.status === 401) {
      const url = new URL(request.url);
      const destination = safeReturnTo(url.pathname + url.search);
      throw transport.respond(
        redirect(`/login?returnTo=${encodeURIComponent(destination)}`, {
          headers,
        }),
      );
    }
    throw transport.respond(
      Response.json({ code: failure.kind }, { status: 403, headers }),
    );
  }
  if (failure instanceof Response) throw transport.respond(failure);
  if (failure instanceof ApiError) {
    const unavailable = [
      "network",
      "timeout",
      "unavailable",
      "cancelled",
    ].includes(failure.kind);
    throw transport.respond(
      Response.json(
        { code: unavailable ? "backend_unavailable" : failure.kind },
        { status: unavailable ? 503 : failure.status, headers },
      ),
    );
  }
  if (failure !== undefined) throw failure;
  return data(result!, { headers: transport.responseHeaders(headers) });
}

export function pageLoader({ request }: { request: Request }) {
  return protectedLoader(request, () => null);
}
