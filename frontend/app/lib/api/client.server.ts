import type { UiError } from "./types";

export class ApiError extends Error {
  readonly kind: UiError["kind"];
  readonly status: number;
  readonly fields?: string[];
  constructor(kind: UiError["kind"], status = 502, fields?: string[]) {
    super(kind);
    this.kind = kind;
    this.status = status;
    this.fields = fields;
  }
}
export function safeError(error: unknown): UiError {
  return error instanceof ApiError
    ? { kind: error.kind, fields: error.fields }
    : { kind: "unexpected" };
}

export async function apiRequest<T>(
  path: string,
  parse: (value: unknown) => T,
  options: {
    method?: string;
    body?: unknown;
    form?: FormData;
    signal?: AbortSignal;
    timeout?: number;
    baseURL?: string;
  } = {},
): Promise<T> {
  const baseURL =
    options.baseURL ?? process.env.BACKEND_API_URL ?? "http://127.0.0.1:8080";
  const timer = AbortSignal.timeout(options.timeout ?? 10_000);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timer])
    : timer;
  try {
    const url = new URL(path, baseURL);
    if (!["http:", "https:"].includes(url.protocol))
      throw new ApiError("unavailable");
    const response = await fetch(url, {
      method: options.method ?? "GET",
      signal,
      redirect: "error",
      headers: {
        Accept: "application/json, application/problem+json",
        ...(options.body === undefined
          ? {}
          : { "Content-Type": "application/json" }),
      },
      body:
        options.form ??
        (options.body === undefined ? undefined : JSON.stringify(options.body)),
    });
    if (!response.ok) {
      const problem: unknown = await response.json().catch(() => null);
      const fields =
        typeof problem === "object" &&
        problem !== null &&
        "errors" in problem &&
        typeof problem.errors === "object" &&
        problem.errors !== null
          ? Object.keys(problem.errors)
          : undefined;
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
    if (error instanceof ApiError) throw error;
    throw new ApiError("network");
  }
}
