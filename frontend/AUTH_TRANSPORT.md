# Phase 2C Step 2: request-scoped authentication transport

This step provides transport only. It adds no auth endpoints, login/logout UI,
route guards, SSE integration or backend/database changes. Existing callers still
need migration; the application is not yet frontend-auth integrated.

## API

`app/lib/api/client.server.ts` exports:

- `createApiClient(incomingRequest, { baseURL?, timeout? })`: create inside each
  React Router loader/action/resource handler. Never cache it globally.
- `client.request(path, parse, { method?, body?, form?, signal?, timeout?, csrfToken? })`:
  retains the JSON/204 parsing, runtime adapters, deadlines and cancellation of
  the existing API client. `body` is JSON; `form` is FormData whose boundary is
  supplied by fetch. Do not provide both.
- `client.responseHeaders(existingHeaders?)`: copy existing route headers and
  append every collected backend Set-Cookie individually. Existing Cache-Control,
  Content-Type, Content-Language, Vary, Location and existing cookies are retained.
- `client.respond(response)`: wrap an unconsumed route Response using those merged
  headers, preserving status, status text and body without buffering it.
- `ApiClient`: the type to pass into feature API helpers during later migration.
- `ApiAuthError`: application `unauthenticated` (401), `forbidden` (403), or
  `csrfInvalid` (403). These are distinct from provider/API-key errors.

Only the exact incoming `MORTIS_SESSION` cookie is forwarded. Other browser cookies,
Authorization and unrelated headers are not copied. Ambiguous duplicates, empty
values and invalid cookie values are omitted. The opaque value is not decoded.
Backend URL configuration is snapshotted per scope, and requests cannot send
credentials to a different origin or a URL containing credentials. Backend
redirects remain rejected, as in the existing client.

For unsafe methods, the incoming `X-CSRF-TOKEN` header is forwarded. A route parsing
a submitted form can explicitly supply its token through `csrfToken`. Safe methods
do not forward it. The transport never obtains CSRF tokens automatically, retries
requests or redirects the browser.

The cookie snapshot is immutable: backend rotations are collected for the outgoing
response, not applied to a hidden cookie jar. Obtain the initial CSRF response,
relay its cookie to the browser, then handle the next browser request with a new
scope. Login/logout cookie security attributes are passed through unchanged.

## Resource-route example (illustrative, not wired into routes)

```ts
import {
  createApiClient,
  ApiAuthError,
  ApiError,
} from "~/lib/api/client.server";

export async function loader({ request }: { request: Request }) {
  const client = createApiClient(request);
  const headers = {
    "Cache-Control": "private, no-store",
    "Content-Language": "en",
  };
  try {
    // Replace this illustrative parser with a validated response adapter.
    const user = await client.request("/api/auth/me", (value) => value);
    return client.respond(Response.json(user, { headers }));
  } catch (error) {
    if (error instanceof ApiAuthError || error instanceof ApiError) {
      // Cookies returned with failures are retained, too.
      return client.respond(
        Response.json({ code: error.kind }, { status: error.status, headers }),
      );
    }
    throw error;
  }
}
```

For SSR loader/action data use React Router `data(value, { headers:
client.responseHeaders(existingHeaders) })`. Route `headers` exports must carry
those cookies through document responses while preserving parent/root language
and cache headers. Keep Set-Cookie fields separate when merging route headers;
do not spread/flatten them into an ordinary object or comma-split them.

For route-level redirects, wrap the redirect Response with `client.respond(...)`
before returning or throwing it. The transport itself makes no redirect decision.
For a 429 response, `ApiError.retryAfter` exposes the backend Retry-After header
for the route to include explicitly; the transport does not overwrite route headers.

Await all backend calls before finalization. If parallel calls fail, await their
settlement (for example with `Promise.allSettled`) before attaching headers. Both
response helpers refuse pending work and finalize the scope exactly once, preventing
duplicate cookie attachment or new calls. Choose one helper for each response. Do not
consume/lock a Response body or start sending it before finalization. The generic
body-preserving wrapper does not implement SSE proxying; that remains a later step.

## Errors and compatibility

- `ApiAuthError` is server control flow, not a `UiError`. `safeError` rethrows it
  so existing catches cannot turn session failures into empty successful loader
  data. Later route integration must handle it explicitly and attach cookies.
- Provider `generation_authentication` and `generation_permissionDenied` remain
  ordinary `ApiError` values with existing provider-specific UI kinds; they do
  not become session failures.
- HTTP 429 is `ApiError("rateLimited", 429)` with optional `retryAfter`.
- HTTP 503 remains `unavailable`; connection failures remain `network`.
- Validation, conflicts, not-found, JSON parsing, 204, cancellation and timeout
  behavior retain their existing contracts. Error messages omit backend details,
  passwords, session cookies and CSRF values.
- The legacy `apiRequest(path, parse, options)` signature is retained for current
  callers but is **not authenticated**: it has no incoming Request or response
  cookie collector. It now shares the typed auth-failure classification. A guard,
  public auth resource or login UI is not implicitly supplied by this compatibility
  entry point.

Do not store session or CSRF values in localStorage, logs, serialized errors or a
global client. Never serialize session cookies or credentials into loader JSON.
CSRF tokens reach the browser only through the intended non-cached initialization
or form-data path. Only the explicit server response helpers should materialize
session Set-Cookie headers.

## Remaining migration inventory

All feature modules still call legacy `apiRequest` and must receive a scoped
`ApiClient` during the later integration step:

- `app/lib/api/characters.server.ts`
- `app/lib/api/conversations.server.ts`
- `app/lib/api/messages.server.ts`
- `app/lib/api/portraits.server.ts` (including `optionalPortraits`' broad catch)
- `app/lib/api/chat-archive.server.ts`
- `app/lib/api/memories.server.ts`
- `app/lib/api/character-state.server.ts`
- `app/lib/api/summaries.server.ts`
- `app/lib/api/lore.server.ts`
- `app/lib/api/imports.server.ts`

Route integration must cover `app-layout.tsx`, `home.tsx`, `mutations.ts`,
`characters-detail.tsx`, `character-memories.tsx`, `character-state.tsx`,
`character-lore.tsx`, `conversation-summary.tsx`, and `chat-search.ts` in
`app/routes/`. Preserve auth failures through catches rather than converting them
to empty data, HTTP 400, or a success-shaped response.

Separate direct backend fetches in `routes/generate.ts`, `routes/portraits.ts`, and
`routes/conversation-export.ts` require explicit integration as well. Generation's
disconnect/Stop requests must retain authentication, supplied CSRF and failure
status; that route is intentionally untouched here. Portrait responses must retain
the backend's private-cache policy instead of replacing it with a weaker one.

Browser mutation submission in `lib/api/mutation.client.ts`,
`lib/api/useActionMutation.ts`, feature forms/fetchers and
`features/chat/streaming/generation.ts` still needs CSRF submission and auth-aware
error handling. Search/export callers also need session-expiration handling.
`root.tsx`/layout response-header composition must preserve language headers and
backend cookies. Application providers/sidebar, protected routes, login/logout and
auth resource handlers remain later work, with no UI changes in this step.

## Verification

```sh
pnpm --dir frontend test
pnpm --dir frontend typecheck
pnpm --dir frontend lint
pnpm --dir frontend format:check
git diff --check
```

API-client tests use mocked fetch responses, including concurrent users, multiple
cookies/Expires values, rotations/deletions, error cookies, CSRF, status handling,
header composition and response finalization. No running backend, PostgreSQL,
installation command or paid provider is used. Node 24 is required by the project
and provides `Headers.getSetCookie()`.
