import {
  ApiAuthError,
  ApiError,
  createApiClient,
  type ApiClient,
} from "../api/client.server.ts";
import { isId } from "../api/models.ts";

type Endpoint = "csrf" | "login" | "guest" | "me" | "logout" | "password";
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function replies(value: unknown) {
  if (
    !object(value) ||
    !Number.isSafeInteger(value.limit) ||
    !Number.isSafeInteger(value.remaining)
  )
    throw new Error("Invalid guest allowance");
  return {
    limit: value.limit as number,
    remaining: value.remaining as number,
  };
}

export function user(value: unknown) {
  if (
    !object(value) ||
    !isId(value.id) ||
    // Only guests have no email.
    (value.role === "GUEST"
      ? value.email !== null
      : typeof value.email !== "string") ||
    typeof value.displayName !== "string" ||
    typeof value.role !== "string" ||
    !["ADMIN", "MEMBER", "GUEST"].includes(value.role) ||
    typeof value.status !== "string" ||
    !["ACTIVE", "DISABLED"].includes(value.status)
  )
    throw new Error("Invalid authenticated user response");
  // Explicit allowlist: never serialize credentials or session internals.
  return {
    id: value.id,
    email: value.email as string | null,
    displayName: value.displayName,
    role: value.role as "ADMIN" | "MEMBER" | "GUEST",
    status: value.status as "ACTIVE" | "DISABLED",
    ...(value.role === "GUEST"
      ? { guestReplies: replies(value.guestReplies) }
      : {}),
  };
}

export type AuthUser = ReturnType<typeof user>;

/** Whether visitors may chat without an account. Unknown counts as no. */
export function guestAccess(client: Pick<ApiClient, "request">) {
  return client
    .request(
      "/api/auth/guest",
      (value) => object(value) && value.enabled === true,
      { expectedStatus: 200 },
    )
    .catch(() => false);
}

function csrf(value: unknown) {
  if (
    !object(value) ||
    typeof value.token !== "string" ||
    !value.token ||
    value.headerName !== "X-CSRF-TOKEN" ||
    value.parameterName !== "_csrf"
  )
    throw new Error("Invalid CSRF response");
  return {
    token: value.token,
    headerName: value.headerName,
    parameterName: value.parameterName,
  };
}

function login(value: unknown) {
  if (
    !object(value) ||
    typeof value.email !== "string" ||
    value.email.length > 254 ||
    !/^[^\s@]+@[^\s@]+$/.test(value.email.trim()) ||
    typeof value.password !== "string" ||
    !value.password.trim() ||
    value.password.length > 1024
  )
    return null;
  return { email: value.email.trim(), password: value.password };
}

function passwordChange(value: unknown) {
  if (
    !object(value) ||
    typeof value.currentPassword !== "string" ||
    typeof value.newPassword !== "string" ||
    value.currentPassword.length > 1024 ||
    value.newPassword.length > 1024
  )
    return null;
  return {
    currentPassword: value.currentPassword,
    newPassword: value.newPassword,
  };
}

/** Resource handlers only: no redirects, global auth state, or token bootstrap. */
export async function authResource(request: Request, endpoint: Endpoint) {
  const client = createApiClient(request);
  const headers = new Headers({ "Cache-Control": "no-store" });
  const json = (body: unknown, status = 200) =>
    client.respond(
      new Response(request.method === "HEAD" ? null : JSON.stringify(body), {
        status,
        headers: new Headers([
          ...headers,
          ["Content-Type", "application/json; charset=utf-8"],
        ]),
      }),
    );
  const mutation = ["login", "guest", "logout", "password"].includes(endpoint);
  if (!(mutation ? ["POST"] : ["GET", "HEAD"]).includes(request.method)) {
    headers.set("Allow", mutation ? "POST" : "GET, HEAD");
    return json({ code: "method_not_allowed" }, 405);
  }
  if (mutation && !request.headers.get("X-CSRF-TOKEN")?.trim())
    return json({ code: "csrf_invalid" }, 403);

  try {
    if (
      (endpoint === "login" || endpoint === "password") &&
      request.headers
        .get("Content-Type")
        ?.split(";")[0]
        .trim()
        .toLowerCase() !== "application/json"
    )
      return json({ code: "invalid_request" }, 400);
    if (endpoint === "password") {
      const input = passwordChange(await request.json().catch(() => null));
      if (!input) return json({ code: "invalid_request" }, 400);
      await client.request("/api/auth/password", () => null, {
        method: "POST",
        body: input,
        expectedStatus: 204,
      });
      return client.respond(new Response(null, { status: 204, headers }));
    }
    if (endpoint === "login") {
      const input = login(await request.json().catch(() => null));
      if (!input) return json({ code: "invalid_request" }, 400);
      return json(
        await client.request("/api/auth/login", user, {
          method: "POST",
          body: input,
          expectedStatus: 200,
        }),
      );
    }
    if (endpoint === "guest")
      return json(
        await client.request("/api/auth/guest", user, {
          method: "POST",
          expectedStatus: 200,
        }),
      );
    if (endpoint === "logout") {
      await client.request(
        "/api/auth/logout",
        (value) => {
          if (value !== null) throw new Error("Invalid logout response");
          return null;
        },
        { method: "POST", expectedStatus: 204 },
      );
      return client.respond(new Response(null, { status: 204, headers }));
    }
    if (endpoint === "csrf")
      return json(
        await client.request("/api/auth/csrf", csrf, { expectedStatus: 200 }),
      );
    return json(
      await client.request("/api/auth/me", user, { expectedStatus: 200 }),
    );
  } catch (error) {
    if (error instanceof ApiAuthError) {
      const code =
        error.kind === "csrfInvalid"
          ? "csrf_invalid"
          : error.kind === "forbidden"
            ? "forbidden"
            : endpoint === "login"
              ? "invalid_credentials"
              : "unauthenticated";
      return json({ code }, error.status);
    }
    if (error instanceof ApiError) {
      if (error.status === 429) {
        if (error.retryAfter) headers.set("Retry-After", error.retryAfter);
        return json(
          {
            code: endpoint === "login" ? "login_rate_limited" : "rate_limited",
          },
          429,
        );
      }
      if (endpoint === "password" && error.fields?.includes("currentPassword"))
        return json({ code: "invalid_current_password" }, 400);
      if (endpoint === "password" && error.fields?.includes("newPassword"))
        return json({ code: "invalid_new_password" }, 400);
      if (error.status === 400 || error.status === 413)
        return json({ code: "invalid_request" }, 400);
      if (
        ["network", "timeout", "cancelled", "unavailable"].includes(error.kind)
      )
        return json({ code: "backend_unavailable" }, 503);
    }
    // Never serialize backend ProblemDetail, rejected values, or raw exceptions.
    return json({ code: "backend_unavailable" }, 502);
  }
}
