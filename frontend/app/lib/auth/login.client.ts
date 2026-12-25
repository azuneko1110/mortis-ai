export type LoginCode =
  | "invalid_request"
  | "invalid_credentials"
  | "login_rate_limited"
  | "rate_limited"
  | "csrf_invalid"
  | "forbidden"
  | "backend_unavailable";
export class LoginFailure extends Error {
  readonly code: LoginCode;
  readonly retryAfter?: string;
  constructor(code: LoginCode, retryAfter?: string) {
    super(code);
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

async function call(path: string, options: RequestInit = {}) {
  let response: Response;
  try {
    response = await fetch(path, {
      ...options,
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
    });
  } catch {
    throw new LoginFailure("backend_unavailable");
  }
  if (!response.ok) {
    const value: unknown = await response.json().catch(() => null);
    const known: LoginCode[] = [
      "invalid_request",
      "invalid_credentials",
      "login_rate_limited",
      "rate_limited",
      "csrf_invalid",
      "forbidden",
    ];
    const code =
      value &&
      typeof value === "object" &&
      "code" in value &&
      known.includes(value.code as LoginCode)
        ? (value.code as LoginCode)
        : "backend_unavailable";
    throw new LoginFailure(
      code,
      response.headers.get("Retry-After") ?? undefined,
    );
  }
  try {
    return (await response.json()) as unknown;
  } catch {
    throw new LoginFailure("backend_unavailable");
  }
}

export async function initializeCsrf(signal?: AbortSignal): Promise<string> {
  const value = await call("/auth/csrf", { signal });
  if (
    !value ||
    typeof value !== "object" ||
    !("token" in value) ||
    typeof value.token !== "string" ||
    !value.token ||
    !("headerName" in value) ||
    value.headerName !== "X-CSRF-TOKEN"
  )
    throw new LoginFailure("backend_unavailable");
  return value.token;
}

/** Keeps an existing account, guest or not. The session changes with a new guest, and its token with it. */
export async function enterAsGuest(signal?: AbortSignal): Promise<string> {
  await call("/auth/guest", {
    method: "POST",
    headers: { "X-CSRF-TOKEN": await initializeCsrf(signal) },
    signal,
  });
  return initializeCsrf(signal);
}

/** A failed mutation is never retried or automatically authorized with a new token. */
export async function signIn(
  email: string,
  password: string,
  csrf: string,
  signal?: AbortSignal,
) {
  await call("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-TOKEN": csrf },
    body: JSON.stringify({ email, password }),
    signal,
  });
  await initializeCsrf(signal);
  const account = await call("/auth/me", { signal });
  if (
    !account ||
    typeof account !== "object" ||
    !("id" in account) ||
    typeof account.id !== "string" ||
    !("status" in account) ||
    account.status !== "ACTIVE"
  )
    throw new LoginFailure("backend_unavailable");
  return account;
}
