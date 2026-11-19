import { generationCodes } from "../../features/chat/streaming/codes.ts";
import { eventErrors } from "../../features/character-events/model.ts";
import type { UiError } from "./types";

export class ApiError extends Error {
  readonly kind: UiError["kind"];
  readonly status: number;
  readonly fields?: string[];
  readonly retryAfter?: string;
  constructor(
    kind: UiError["kind"],
    status = 502,
    fields?: string[],
    retryAfter?: string,
  ) {
    super(kind);
    this.kind = kind;
    this.status = status;
    this.fields = fields;
    this.retryAfter = retryAfter;
  }
}
/** Session/CSRF failures are server control flow, never provider credential errors. */
export class ApiAuthError extends Error {
  readonly kind: "unauthenticated" | "forbidden" | "csrfInvalid";
  readonly status: 401 | 403;
  constructor(kind: ApiAuthError["kind"], status: 401 | 403) {
    super(kind);
    this.kind = kind;
    this.status = status;
  }
}

export function safeError(error: unknown): UiError {
  // Existing route catches must not turn failed authentication into empty data.
  if (error instanceof ApiAuthError) throw error;
  return error instanceof ApiError
    ? { kind: error.kind, fields: error.fields }
    : { kind: "unexpected" };
}

export interface ApiRequestOptions {
  method?: string;
  body?: unknown;
  form?: FormData;
  signal?: AbortSignal;
  timeout?: number;
  baseURL?: string;
  /** Reject unexpected success statuses before accepting the response contract. */
  expectedStatus?: number;
  /** Explicit cache/encoding negotiation only; authentication headers are scoped. */
  headers?: HeadersInit;
}
export interface ScopedRequestOptions extends Omit<
  ApiRequestOptions,
  "baseURL"
> {
  /** Extract from the submitted form when the browser did not send a header. */
  csrfToken?: string;
}

/** Compatibility entry point. Existing callers still need request-scope migration. */
export async function apiRequest<T>(
  path: string,
  parse: (value: unknown) => T,
  options: ApiRequestOptions = {},
): Promise<T> {
  return performRequest(path, parse, options);
}

function sessionCookie(request: Request): string | undefined {
  const cookies = (request.headers.get("Cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith("MORTIS_SESSION="));
  // Reject ambiguous duplicate cookies rather than choosing a session implicitly.
  if (cookies.length !== 1) return undefined;
  const value = cookies[0].slice("MORTIS_SESSION=".length);
  return /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/.test(value)
    ? cookies[0]
    : undefined;
}

/** Create once per incoming loader/action/resource request; never cache globally. */
export function createApiClient(
  incoming: Request,
  options: Pick<ApiRequestOptions, "baseURL" | "timeout"> = {},
) {
  const defaults = {
    ...options,
    baseURL:
      options.baseURL ?? process.env.BACKEND_API_URL ?? "http://127.0.0.1:8080",
  };
  const cookie = sessionCookie(incoming);
  const submittedCsrf = incoming.headers.get("X-CSRF-TOKEN") ?? undefined;
  const cookies: string[] = [];
  let pending = 0;
  let sealed = false;

  function responseHeaders(existing?: HeadersInit): Headers {
    if (sealed)
      throw new Error("Response headers have already been finalized.");
    if (pending !== 0)
      throw new Error(
        "Await backend requests before finalizing response headers.",
      );
    sealed = true;
    const headers = new Headers(existing);
    // Node 24 getSetCookie preserves Expires commas and separate cookie fields.
    for (const value of cookies) headers.append("Set-Cookie", value);
    return headers;
  }

  async function scopedRequest<T>(
    path: string,
    parse: (value: unknown) => T,
    requestOptions: ScopedRequestOptions = {},
    read?: (response: Response) => Promise<T>,
  ): Promise<T> {
    if (sealed)
      throw new Error("Response headers have already been finalized.");
    pending++;
    const method = (requestOptions.method ?? "GET").toUpperCase();
    const csrfToken = ["GET", "HEAD", "OPTIONS"].includes(method)
      ? undefined
      : (requestOptions.csrfToken ?? submittedCsrf);
    try {
      return await performRequest(
        path,
        parse,
        {
          ...defaults,
          ...requestOptions,
          baseURL: defaults.baseURL,
          method,
          signal: requestOptions.signal
            ? AbortSignal.any([incoming.signal, requestOptions.signal])
            : incoming.signal,
        },
        {
          cookie,
          csrfToken,
          receive: (headers) => cookies.push(...headers.getSetCookie()),
        },
        read,
      );
    } finally {
      pending--;
    }
  }
  return {
    request: <T>(
      path: string,
      parse: (value: unknown) => T,
      options: ScopedRequestOptions = {},
    ) => scopedRequest(path, parse, options),
    /** Binary/conditional responses share the same cookie scope and error mapping. */
    raw: (path: string, options: ScopedRequestOptions = {}) =>
      scopedRequest<Response>(
        path,
        () => {
          throw new Error("Raw response must not be JSON parsed");
        },
        options,
        async (response) => response,
      ),
    responseHeaders,
    /** Wrap a Response before returning it; never consume or buffer its body. */
    respond(response: Response): Response {
      if (response.bodyUsed || response.body?.locked)
        throw new Error("Finalize headers before consuming the response body.");
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders(response.headers),
      });
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

async function performRequest<T>(
  path: string,
  parse: (value: unknown) => T,
  options: ApiRequestOptions,
  auth?: {
    cookie?: string;
    csrfToken?: string;
    receive: (headers: Headers) => void;
  },
  read?: (response: Response) => Promise<T>,
): Promise<T> {
  const baseURL =
    options.baseURL ?? process.env.BACKEND_API_URL ?? "http://127.0.0.1:8080";
  const timer = AbortSignal.timeout(options.timeout ?? 10_000);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timer])
    : timer;
  try {
    const url = new URL(path, baseURL);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.origin !== new URL(baseURL).origin ||
      url.username ||
      url.password
    )
      throw new ApiError("unavailable");
    const response = await fetch(url, {
      method: options.method ?? "GET",
      signal,
      redirect: "error",
      headers: {
        ...Object.fromEntries(
          ["If-None-Match", "Accept-Encoding"].flatMap((name) => {
            const value = new Headers(options.headers).get(name);
            return value === null ? [] : [[name, value]];
          }),
        ),
        Accept:
          new Headers(options.headers).get("Accept") ??
          "application/json, application/problem+json",
        ...(auth?.cookie ? { Cookie: auth.cookie } : {}),
        ...(auth?.csrfToken ? { "X-CSRF-TOKEN": auth.csrfToken } : {}),
        ...(options.body === undefined
          ? {}
          : { "Content-Type": "application/json" }),
      },
      body:
        options.form ??
        (options.body === undefined ? undefined : JSON.stringify(options.body)),
    });
    // Capture immediately, before error handling or body parsing can throw.
    auth?.receive(response.headers);
    if (!response.ok && !(read && response.status === 304)) {
      const problem: unknown = await response.json().catch(() => null);
      const fields =
        typeof problem === "object" &&
        problem !== null &&
        "errors" in problem &&
        typeof problem.errors === "object" &&
        problem.errors !== null
          ? Object.keys(problem.errors)
          : undefined;
      const code =
        typeof problem === "object" && problem !== null && "code" in problem
          ? problem.code
          : undefined;
      if (typeof code === "string" && code.startsWith("generation_")) {
        const kind = code.slice("generation_".length);
        if (
          generationCodes.some((known) => known === kind) &&
          !["unauthenticated", "forbidden", "csrfInvalid"].includes(kind)
        )
          throw new ApiError(
            kind as UiError["kind"],
            response.status,
            fields,
            response.headers.get("Retry-After") ?? undefined,
          );
      }
      if (response.status === 401)
        throw new ApiAuthError("unauthenticated", 401);
      if (response.status === 403)
        throw new ApiAuthError(
          code === "csrf_invalid" ? "csrfInvalid" : "forbidden",
          403,
        );
      if (response.status === 429)
        throw new ApiError(
          "rateLimited",
          429,
          fields,
          response.headers.get("Retry-After") ?? undefined,
        );
      if (typeof code === "string" && Object.hasOwn(eventErrors, code))
        throw new ApiError(
          eventErrors[code as keyof typeof eventErrors],
          response.status,
        );
      const kind =
        response.status === 409 &&
        typeof problem === "object" &&
        problem !== null &&
        "code" in problem &&
        problem.code === "lore_conflict"
          ? "loreConflict"
          : response.status === 409 &&
              typeof problem === "object" &&
              problem !== null &&
              "code" in problem &&
              problem.code === "summary_conflict"
            ? "summaryConflict"
            : response.status === 409 &&
                typeof problem === "object" &&
                problem !== null &&
                "code" in problem &&
                problem.code === "state_conflict"
              ? "stateConflict"
              : response.status === 409 &&
                  typeof problem === "object" &&
                  problem !== null &&
                  "code" in problem &&
                  problem.code === "legacy_import_overlap"
                ? "importConflict"
                : response.status === 404
                  ? "notFound"
                  : [400, 413].includes(response.status)
                    ? "validation"
                    : response.status === 503
                      ? "unavailable"
                      : "unexpected";
      throw new ApiError(kind, response.status, fields);
    }
    if (
      options.expectedStatus !== undefined &&
      response.status !== options.expectedStatus
    )
      throw new ApiError("unexpected");
    if (read) return await read(response);
    if (response.status === 204) return parse(null);
    if (!response.headers.get("content-type")?.includes("json"))
      throw new ApiError("unexpected");
    try {
      return parse(await response.json());
    } catch {
      throw new ApiError("unexpected");
    }
  } catch (error) {
    if (options.signal?.aborted) throw new ApiError("cancelled", 499);
    if (timer.aborted) throw new ApiError("timeout", 504);
    if (error instanceof ApiError || error instanceof ApiAuthError) throw error;
    throw new ApiError("network");
  }
}
