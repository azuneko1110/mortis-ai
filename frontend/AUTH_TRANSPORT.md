# Phase 2C: authentication transport and resource routes

Step 2 provides request-scoped transport. Step 3 adds the four same-origin auth
resource routes below. Step 4 adds the login page, independent SSR page guards,
authenticated page reads and an account indicator. Step 5 integrates non-streaming
feature APIs, resource/action checks, and browser CSRF submission. Step 6 adds
logout and an account-owned cleanup boundary. Step 7 integrates authenticated
generation/SSE, Stop acknowledgements, Retry and stream lifecycle cleanup.
Backend/database changes remain out of scope.

## API

`app/lib/api/client.server.ts` exports:

- `createApiClient(incomingRequest, { baseURL?, timeout? })`: create inside each
  React Router loader/action/resource handler. Never cache it globally.
- `client.request(path, parse, { method?, body?, form?, signal?, timeout?, csrfToken?, expectedStatus? })`:
  retains the JSON/204 parsing, runtime adapters, deadlines and cancellation of
  the existing API client. `body` is JSON; `form` is FormData whose boundary is
  supplied by fetch. Do not provide both. Optional `expectedStatus` rejects an
  unexpected success status before parsing, while retaining response cookies.
- `client.raw(path, options?)`: binary/conditional response support through the
  same request scope, error classification and cookie collector. It does not
  consume the body. Explicit `If-None-Match` and `Accept-Encoding` negotiation
  headers are allowlisted; caller Cookie/Authorization overrides are ignored.
  A 304 is accepted only on the raw path. Finalize response headers before
  returning its body. Step 7 uses this path for SSE with explicit Accept negotiation.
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

## Same-origin authentication resources (Step 3)

Registered in `app/routes.ts` outside the application layout; no UI or guards run:

| URL            | Method | Request                                                    | Success                                                        |
| -------------- | ------ | ---------------------------------------------------------- | -------------------------------------------------------------- |
| `/auth/csrf`   | GET    | Existing session cookie, if any                            | 200 `{ token, headerName, parameterName }` plus session cookie |
| `/auth/login`  | POST   | JSON `{ email, password }`, `X-CSRF-TOKEN`, session cookie | 200 safe user fields plus rotated session cookie               |
| `/auth/me`     | GET    | Session cookie                                             | 200 safe user fields                                           |
| `/auth/logout` | POST   | `X-CSRF-TOKEN`, session cookie                             | 204, empty body, backend cookie deletion                       |

`app/lib/auth/resources.server.ts` shares validation and error handling. Each route
creates one `createApiClient(request)` and finalizes every response through
`client.respond`, including failures. Every response uses `Cache-Control: no-store`.
GET resources support HEAD with no body. Other methods return 405 with `Allow`.
These are JSON resource routes, not navigable pages. No `returnTo` or redirects
are supported; supplied return destinations are ignored.

Login accepts `application/json` (including charset parameters). It validates
email/password types, basic email syntax and backend length limits, trims only
email, preserves password whitespace, and drops extra input fields. Form-encoded
input is not supported yet. Responses allowlist only `id`, `email`, `displayName`,
`role`, and `status`; credentials and session internals are never returned. CSRF
responses allowlist the three backend contract fields. Invalid backend contracts
or unexpected success statuses produce a safe 502 response.

Failures return only `{ code }`, never raw backend errors or rejected values:

| Status | Code                                                                                     |
| ------ | ---------------------------------------------------------------------------------------- |
| 400    | `invalid_request`                                                                        |
| 401    | `invalid_credentials` for login; `unauthenticated` otherwise                             |
| 403    | `csrf_invalid` or `forbidden`                                                            |
| 429    | `login_rate_limited` for login; `rate_limited` otherwise; backend `Retry-After` retained |
| 502    | `backend_unavailable` for invalid backend contracts or unexpected backend failures       |
| 503    | `backend_unavailable` for connection failures, timeouts or backend unavailability        |

Missing caller CSRF headers on login/logout are rejected locally with 403. Invalid
tokens go to Spring Security for validation. No handler silently fetches tokens.
Cookies on backend failures still reach the browser. No CORS policy or production
cookie attributes are changed.

Browser flow used by the login page:

1. GET `/auth/csrf` using same-origin credentials. Let the browser apply Set-Cookie.
2. POST JSON to `/auth/login` with the returned token in `X-CSRF-TOKEN` and the
   browser session cookie. Let the browser apply the rotated cookie.
3. GET `/auth/csrf` again after login: Spring Security resets CSRF on login.
4. Use the refreshed token for logout and subsequent mutations. GET `/auth/me`
   checks the current session without requiring a CSRF token.

Each call is a new incoming request scope; there is no server cookie jar. Browser
callers should use same-origin fetch credentials (the fetch default). A future SSR
caller must also relay the resource response cookies before a subsequent scope.
The resource routes alone do not protect feature entry points. Independent page
guards protect pages; the Step 5 boundary below separately protects non-streaming
resources and actions. SSE remains deferred.

## Login and page guards (Step 4)

`/login` is a public, SSR-rendered English/Chinese page outside the application
layout. It uses the existing theme, labels, autocomplete, password visibility,
focusable error alerts and loading/duplicate-submit protection. JavaScript is
required for the JSON resource flow. CSRF initialization happens in the browser
through `/auth/csrf`, allowing the browser to apply its HttpOnly session cookie
before submitting `/auth/login`. No server-side cookie jar is introduced.

`lib/auth/login.client.ts` performs login once, then explicitly refreshes CSRF and
fetches `/auth/me`. Successful login navigates with a fresh document so old account
providers/caches are discarded and the destination reloads its SSR identity/data.
Email/password and CSRF values remain transient component/request memory. Password
fields clear after attempts. Failed login is never automatically retried; an
expired CSRF token requires explicit initialization by the user. Rate limits,
invalid credentials, forbidden and backend failures show localized messages.

`lib/auth/return-to.ts` validates destinations in both the login loader and browser
navigation. It rejects external/protocol-relative URLs, backslashes, controls,
encoded escape variants, and auth/resource/login destinations. Invalid values
fall back to `/`. Login itself has no guard and no automatic redirect, avoiding
login/guard loops when the backend is unavailable or a session has been revoked.

`lib/auth/guard.server.ts` exports `protectedLoader(request, callback)`:

1. Construct a new transport and verify `/api/auth/me` before invoking page reads.
2. Supply the same scoped client and validated safe user to the callback. Read
   helpers accept the client as their final optional argument. Step 5 also supplies
   scoped clients to all non-streaming feature actions; CRUD payloads are unchanged.
3. Track and await all backend reads, even after an early parallel failure. Session
   failures from optional-data catches still fail the guard, and every collected
   cookie is finalized before a response is returned or thrown.
4. Redirect application-session 401 to `/login` with a sanitized `returnTo`.
   Disabled identities are rejected as unauthenticated. Backend connection,
   availability and timeout failures return 503 without a login redirect. Provider
   credential errors remain separate; unrelated page errors retain their handling.

There is no global auth state, cookie jar, request cache or shared headers. Layout
and child checks may run in parallel, each with its own request scope. Each child
loader is protected independently, including routes previously without loaders.
`lib/auth/headers.ts` composes root language/Vary headers, no-store and separate
cookies from loader/action/error headers in document responses. The root itself
remains public for login/resources and displays a localized backend-unavailable
message for guard 503 errors.

The layout receives the SSR user's display name/email and replaces the disabled
Guest Workspace control with an account indicator in both sidebars. On window
focus/pageshow it revalidates read loaders. A guard 401 removes protected content
by navigating to login; it never retries a mutation or generation. This is not a
global interception of SSE errors; active streams remain unchanged. Step 5 adds
explicit resource/mutation session-expiration signaling described below. Step 6 adds a minimal logout action; account-management UI remains out of scope.

### Entry-point inventory (current)

| Entry point                                                                                                        | Protection                                                                            |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Application layout                                                                                                 | Independent `/me` check; scoped character/conversation list reads                     |
| `/` (including conversation/message query deep links)                                                              | Independent check; scoped message window, conversation and optional portrait reads    |
| `/characters`, `/characters/new`, `/settings`, `/import`                                                           | Independent page loader check, including client navigation/revalidation               |
| `/characters/:characterId`, `/characters/:characterId/edit`                                                        | Independent check (edit reuses detail loader); scoped detail/portrait reads           |
| `/characters/:characterId/memories`                                                                                | Independent loader check; scoped character, memory, settings and capabilities reads   |
| `/characters/:characterId/lore`                                                                                    | Independent loader check; scoped character/lore reads                                 |
| `/characters/:characterId/state`                                                                                   | Independent loader check; scoped character/state/job reads                            |
| `/conversations/:conversationId/summary`                                                                           | Independent loader check; scoped conversation/summary/job reads                       |
| `/login`, root language loader, static assets                                                                      | Intentionally public                                                                  |
| `/auth/*`                                                                                                          | Dedicated Step 3 auth contracts; backend checks session/CSRF as appropriate           |
| Actions on memories/lore/state/summary pages                                                                       | **Step 5:** independent session check and caller CSRF; loaders do not protect actions |
| `/resources/mutations`, `/resources/chat-search`                                                                   | **Step 5:** independent session checks; mutations require caller CSRF                 |
| `/resources/portraits/:characterId/:expression` (loader/action), `/resources/conversations/:conversationId/export` | **Step 5:** independent session checks; mutations require caller CSRF                 |
| `/resources/generate`, including cancellation/Stop                                                                 | **Step 7:** independent session/CSRF checks before SSE; explicit owned Stop           |

Generation and Stop now use the same scoped boundary and transport (Step 7).
Spring Security continues to protect the real backend; the frontend has no ADMIN
bypass. Full-stack test harnesses require their own login/CSRF setup before
running against a secured backend. No real PostgreSQL tests are run in this step.

## Protected feature APIs and CSRF (Step 5)

`lib/auth/feature.server.ts` implements `featureRoute(request, run, failure)`:

- Each resource/action independently checks `/api/auth/me` through a fresh scoped
  transport before parsing inputs or reading protected feature data.
- The callback receives the scoped client and a function accepting a submitted
  form token. The caller's `X-CSRF-TOKEN` header takes precedence; native router
  forms use `_csrf` in their body, explicitly translated to the backend header.
- Every unsafe backend request requires a nonempty caller-supplied token. The
  server never obtains CSRF to authorize a mutation. Spring Security validates
  the supplied token; the backend still enforces ownership and account status.
- All parallel requests settle before finalization. Cookies on checks, errors,
  rotations, deletion, uploads and binary responses remain separate Set-Cookie
  fields. No frontend API redirects to a login HTML page.
- Failures retain HTTP status and safe UI error contracts. Session 401 has
  `{ error: { kind: "unauthenticated" } }` (plus existing route-specific failure
  fields), with `X-Mortis-Auth: expired`. Permission 403 is `forbidden`; CSRF 403
  is `csrfInvalid`. Provider `authentication`/`permissionDenied` remain separate.
  Rate limits retain Retry-After; backend network/availability failures use 503.
- Existing successful page-action redirects keep Location and other headers.
  Form action failures use React Router data/actionData with the real status.

All active non-streaming feature call sites now pass the scoped client: character
and conversation CRUD, legacy import, memory settings/extraction/backfill, state,
lore/preview, summary operations, search, portrait metadata/uploads/deletes/settings,
and page reads. Message-list helpers also accept a scope, but have no active
caller; the current chat page uses the protected message-window endpoint. Library
legacy fallbacks remain only for compatibility, not active authenticated routing.

Portrait reads and exports use the small `client.raw` extension rather than a
second client. Cookie filtering, errors, isolation, cancellation, URL restrictions
and finalization all reuse the established transport. `binary.server.ts` copies
representation/download headers (including language, disposition, length, ETag)
and preserves backend private/no-store cache policies. Portrait 304 responses keep
private caching and cookies. Exports retain bounded lengths, content types and
no-store. Response bodies are passed through without JSON conversion; no headers
are modified after returning a streaming body.

### Browser token and expiration strategy

`CsrfProvider` is mounted per authenticated account. It obtains `/auth/csrf` once
and holds the token only in component memory. Login still refreshes CSRF before a
full navigation; the new mounted account initializes its current token. Nothing
is stored in localStorage/sessionStorage or a process-global token cache.

`CsrfForm` adds the caller token to native router/fetcher forms while preserving
their existing submission and actionData behavior. JSON mutations send the token
in `X-CSRF-TOKEN` through `mutation.client.ts`; imperative portrait settings send
the same context token as a form field. The standalone mutation helper can perform
explicit browser initialization when called without a token, but never retries a
failed mutation. Missing tokens block unsafe submission. Initialization is never
performed by a server feature action.

`response.client.ts` reads the explicit session-expiry response header and emits
`mortis:auth-expired`. The authenticated layout immediately hides its protected
content and replaces the document with a safe login destination. Search, downloads
and JSON mutations use this handler; router forms/fetchers report the same signal
through ApiFeedback. Native portrait image failures verify `/auth/me` before
signaling expiration, so ordinary missing-image/network failures retain fallback
behavior. Provider authentication failures do not trigger this signal.

A CSRF rejection emits `mortis:csrf-invalid` and clears the mounted token. The UI
requires an explicit page reload to reinitialize; it never refreshes a token and
replays the failed operation. Logout now uses the same mounted token (Step 6);
revoked sessions are rejected before any subsequent unsafe backend operation. There is no new polling,
unsafe retry or generation replay.

### Step 5 deferred integration (resolved in Step 7 below)

At the end of Step 5, generation/SSE/Stop callers remained unintegrated:
`routes/generate.ts` (including cancellation) and
`features/chat/streaming/generation.ts`. Their source and behavior are unchanged.
On the real secured backend they still require the next phase's session/CSRF and
stream revocation integration; the non-streaming work does not make generation
authenticated. Account management remains separate work.

## General resource-route example (illustrative)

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

## Feature API modules

Every module below accepts scoped clients; all active non-streaming callers pass
one. Optional legacy fallbacks are retained for compatibility only:

- `app/lib/api/characters.server.ts`
- `app/lib/api/conversations.server.ts`
- `app/lib/api/messages.server.ts` (currently unused list helper)
- `app/lib/api/portraits.server.ts`
- `app/lib/api/chat-archive.server.ts`
- `app/lib/api/memories.server.ts`
- `app/lib/api/character-state.server.ts`
- `app/lib/api/summaries.server.ts`
- `app/lib/api/lore.server.ts`
- `app/lib/api/imports.server.ts`

## Verification

```sh
pnpm --dir frontend test
pnpm --dir frontend typecheck
pnpm --dir frontend lint
pnpm --dir frontend format:check
pnpm --dir frontend build
git diff --check
```

API-client tests use mocked fetch responses, including concurrent users, multiple
cookies/Expires values, rotations/deletions, error cookies, CSRF, status handling,
header composition and response finalization. No running backend, PostgreSQL,
installation command or paid provider is used. Node 24 is required by the project
and provides `Headers.getSetCookie()`.

`tests/auth-resources.test.mjs` imports the actual route handlers and mocks backend
fetch only. It covers CSRF initialization, credential validation, safe responses,
cookie rotation/deletion, explicit post-login CSRF initialization, error cookies,
401/403/429/502/503, Retry-After, no-store, method restrictions, malformed backend
contracts, HEAD and concurrent session isolation. No PostgreSQL is used.

`tests/auth-guards.test.mjs` mocks backend/resource fetches to cover safe return
paths, independent guards, disabled accounts, session expiry, parallel isolation,
late failure cookies, provider-error separation, header composition and the browser
login sequence/errors. `tests/e2e/auth.spec.ts` runs the production frontend against
the in-memory backend fixture for rendering, localization/accessibility, cookie
rotation, deep links, refresh, expiry/revocation, duplicate submits and failures.
Existing browser fixtures explicitly sign in through the auth resources. The
in-memory backend now enforces sessions and CSRF on non-streaming `/api/v1` calls;
fixture setup uses an explicit `/__seed/api/v1` test-only namespace. Step 7 also enforces session, CSRF and ownership for
generation/Stop, models revocation, and counts fake provider starts/cancellations.
`tests/protected-features.test.mjs` covers scoped CRUD, form-token forwarding,
401/403 distinctions, provider errors, rate limits/outages, concurrent users,
rotation/deletion, multipart uploads, raw binary headers/cookies, 304 and browser
signals. `tests/e2e/protected-apis.spec.ts` exercises actual production resource
routes/actions, anonymous denial, ownership and CSRF failures, session-expiry UI,
and explicit reload after invalid CSRF. No real backend or database is used.

## Step 4 changed-file inventory

- Auth helpers: `app/lib/auth/guard.server.ts`, `headers.ts`, `login.client.ts`,
  `return-to.ts`, and `resources.server.ts` (exported safe user adapter/type).
- Routing/document: `app/routes.ts`, `app/root.tsx`, and `app/routes/login.tsx`.
- Page guards: `app/routes/app-layout.tsx`, `home.tsx`, `characters.tsx`,
  `characters-new.tsx`, `characters-detail.tsx`, `characters-edit.tsx`,
  `character-memories.tsx`, `character-lore.tsx`, `character-state.tsx`,
  `conversation-summary.tsx`, `settings.tsx`, and `legacy-import.tsx`.
- Scoped read helpers: the eight API modules in the migration inventory above.
- Layout: `app/components/layout/AppLayout.tsx` and `AppSidebar.tsx`.
- Translations: `app/i18n/locales/en.json` and `zh-CN.json`.
- Tests/fixtures: `tests/auth-guards.test.mjs`, `tests/e2e/auth.spec.ts`,
  `tests/e2e/fixtures.ts`, `tests/e2e/settings.spec.ts`, and
  `tests/support/backend.mjs`.
- Documentation: `AUTH_TRANSPORT.md`.

## Step 5 changed-file inventory

- Transport: `app/lib/api/client.server.ts` (raw response extension only), all ten
  feature API modules above, `mutation.client.ts`, `useActionMutation.ts`, `types.ts`.
- Boundaries: `app/lib/auth/feature.server.ts`, `binary.server.ts`,
  `response.client.ts`, `CsrfForm.tsx`.
- Routes: `mutations.ts`, `chat-search.ts`, `portraits.ts`, `conversation-export.ts`,
  actions/forms in `character-memories.tsx`, `character-state.tsx`,
  `character-lore.tsx`, `conversation-summary.tsx`, and `app-layout.tsx`.
- Browser callers: `features/portraits/PortraitEditor.tsx`,
  `features/chat-archive/ChatSearchDialog.tsx`, `ConversationExportButtons.tsx`,
  and `components/common/ApiFeedback.tsx`.
- English/Chinese API error translations, focused unit/browser tests, in-memory
  backend auth enforcement and browser fixture setup URLs; this document.
- No backend, migration, generation/SSE/Stop source, or logout UI changes.

## Logout and private-state cleanup (Step 6)

The desktop and mobile account areas share one `LogoutProvider`. The minimal
English/Chinese action has a disabled/busy state, accessible name and a synchronous
shared submission lock; there is no confirmation dialog. Initial CSRF must be
ready before the action is enabled.

`logout.client.ts` sends exactly one `POST /auth/logout` with the mounted caller
CSRF token and same-origin credentials. Only a 204 confirms logout. The existing
resource route forwards the backend cookie deletion and already requires backend 204. No cookie is removed manually, no token is minted to bypass failure, and no
unsafe request is retried automatically.

If logout fails (including 401, 403, non-204 success, throttling, or network error),
a separate no-store `GET /auth/me` checks for independently confirmed expiration.
Only that check's 401 permits expiration cleanup; the outcome is `expired`, never
a claimed successful logout. A 200, unavailable check, or other status retains
the account UI and shows a safe localized logout failure. Network/backend failures
allow explicit retry. Invalid CSRF clears the token and requires explicit page
reload before another attempt, consistent with feature mutations. A missing token
cannot issue a logout POST.

### Account boundary and cleanup ownership

`ProtectedSession` is keyed by the SSR user ID and encloses CSRF, logout,
conversation and character providers plus the route outlet. Confirmed logout and
the existing application-session 401 signal use the same cleanup path:

1. Hide the private root synchronously, before scheduling React updates/navigation.
2. Dispose the account lifecycle signal and cleanup callbacks. Mutation and CSRF
   initialization signals are linked to it; late mutation results cannot revalidate
   data or navigate the old account after disposal.
3. Unmount the private subtree. This discards CSRF, account/logout state, composer
   drafts, conversation streams/retry/error maps, character/form state, selected
   dialog state, search results and export work. Existing unmount cleanups abort
   pending controllers and revoke preview object URLs.
4. Replace the document with `/login` for confirmed logout, or a validated local
   returnTo for expiration. A new document invalidates the previous router data,
   fetchers, providers and private caches. The new login CSRF request can legitimately
   create a new **anonymous** session cookie; it is not the logged-out session.

No persisted conversation/message/character data is deleted. Returning to the same
account reloads confirmed server history, while drafts and retry tokens stay gone.
Changing SSR user ID remounts the entire boundary, not just CSRF. Provider/API-key
401 errors still do not emit the application-session expiration signal.

`pagehide` also hides/disposes private content before a possible BFCache snapshot.
A persisted `pageshow` reloads through SSR guards while the old private root remains
hidden. Normal full-document navigation therefore does not retain private drafts
for history restoration. This prevents history/back navigation from briefly
showing an old account after logout; it does not modify authentication cookies or
server ownership enforcement.

### Step 6 streaming inventory (historical; integrated in Step 7 below)

`session-lifecycle.ts` exports a per-account `signal`, `register(cleanup)` and
idempotent `dispose()`. `useProtectedSession()` exposes that scope for future SSE
integration. Cleanup callbacks are isolated so one failure does not block others.
There is no process-global or browser-global authentication store.

Existing streaming ownership is unchanged:

- `features/conversations/hooks/useConversationManager.ts` owns pending
  AbortControllers, request/content retry tokens, responding/retryable state,
  expression/stream segments and confirmed message DTO overlays. Its existing
  unmount handler aborts controllers and clears the pending map.
- `features/chat/components/ChatInput.tsx` owns the per-conversation draft map.
  `useChat.ts`/`ChatPanel.tsx` read the manager and protected route history.
- `features/chat/streaming/generation.ts` owns generation fetch/SSE parsing and
  the existing `cancelGeneration` request. Abort listeners/finalizers in the
  conversation manager may make their existing cancellation attempts on unmount.
- `routes/generate.ts` still owns the backend SSE proxy and disconnect/Stop paths.

These generation, Stop, retry and SSE sources were not changed. Discarding the
account subtree triggers existing unmount behavior; the new lifecycle interface
is **not yet wired directly into generation transport**. Local abort/cleanup and
best-effort cancellation attempts do not prove remote generation stopped. The
logout UI reports only session logout, not remote cancellation success. Backend
stream authorization/revocation and authenticated Stop confirmation remain the
next phase.

### Step 6 validation and changed files

- Auth helpers: `lib/auth/logout.client.ts`, `LogoutProvider.tsx`,
  `ProtectedSession.tsx`, `session-lifecycle.ts`, and `CsrfForm.tsx`.
- Layout/callers: `routes/app-layout.tsx`, `components/layout/AppSidebar.tsx`,
  `lib/api/useActionMutation.ts`.
- Translations: `i18n/locales/en.json`, `i18n/locales/zh-CN.json`.
- Tests: `tests/logout.test.mjs`, `tests/e2e/logout.spec.ts`,
  `tests/e2e/accessibility.spec.ts` (the drawer now wraps focus to Logout), and
  `tests/support/backend.mjs` (a second fixture identity for account-switch tests;
  it does not model new backend ownership logic).
- Documentation: `AUTH_TRANSPORT.md`.

Unit tests cover exact 204, missing/invalid CSRF, failures and independent probes,
network errors, aborted work, cleanup callbacks and isolated account scopes.
Browser tests cover cookie deletion, duplicate requests, safe failures/retry,
expiration, pending work, account switching, drafts/retry caches, retained server
history, back navigation, keyboard loading states and Chinese mobile logout.
The production frontend uses the in-memory fixture only; no real PostgreSQL,
migrations, backend authentication changes or user data modifications are involved.

## Authenticated streaming, Stop and Retry (Step 7)

`routes/generate.ts` delegates to `lib/api/generation.server.ts`. Both POST and
DELETE use `featureRoute` and `createApiClient(request)` indirectly, with their own
session check, allowlisted MORTIS_SESSION, caller CSRF, ownership enforcement and
safe error/cookie propagation. The bounded JSON payload remains
`{ conversationId, requestId, content }` for generation and IDs for Stop. The
server never obtains a CSRF token to authorize either operation.

Generation sends `{ requestId, content }` to the backend through `client.raw`, with
`Accept: text/event-stream`. The transport's explicit Accept override and safe
`generation_*` error classification preserve Spring content negotiation/provider
errors; other authentication/cookie behavior is unchanged. Before SSE commits,
401/403/404/429/unavailability are normal safe JSON `{ code }` failures (including
Retry-After and error cookies). Provider authentication is distinct from session 401. Backend cookies are finalized separately before returning the body.

SSE responses preserve event bytes/order and Content-Type/Content-Language, with
`private, no-store, no-transform` and proxy buffering disabled. One chunk is read
at a time with backpressure; the body is never JSON-parsed or fully buffered.
Incoming abort, consumer cancellation and the existing 200-second upper deadline
abort/cancel the upstream reader. None of those paths sends a DELETE or changes
response headers after streaming begins.

### Cancellation contract

The actual backend contract is
`DELETE /api/v1/conversations/{conversationId}/generations/{requestId}`. It checks
ownership and returns 204 after attempting cancellation; it can also acknowledge
an already-terminal/absent matching request. Its worker wait is bounded. Therefore
204 is an **acknowledgement**, not proof that provider computation has physically
stopped or that work completed before the request can be rolled back.

An explicit user Stop:

1. Aborts local reading and discards partial text/segments.
2. Sends exactly one authenticated/CSRF-protected DELETE with the same request ID.
3. Accepts only backend 204, relayed as BFF 204, as acknowledged.
4. Displays pending/acknowledged/unconfirmed states distinctly. Failure retains
   its safe auth/CSRF/permission/network error. Session 401 clears private UI.

The generic disconnect path no longer sends best-effort DELETE. Failed DELETE,
non-204 success, ownership denial and network errors never become successful Stop.
Retry is held while Stop is pending; Stop is not automatically retried.

### Retry and account lifecycle

`useConversationManager` supplies the current mounted CSRF token to generation,
Stop and welcome-conversation creation. Explicit Retry reuses the original saved
request ID/content, preserving backend receipt reconciliation without duplicate
user persistence. Pending maps prevent overlapping requests. Auth/permission/CSRF
rejections remove retry eligibility; nothing refreshes CSRF to replay generation.
No paid request is automatically repeated.

Streaming registers with ProtectedSession's per-account cleanup and uses the
combined browser/account AbortSignal. Account disposal clears request/content
refs and immediately aborts readers; every event and asynchronous finalizer checks
the account lifetime. A late old finalizer cannot clear a newer active stream. Scoped resource responses
also check abort before emitting authentication/CSRF signals, so an old HTTP 401
cannot expire a newly mounted account.

`registerStreamCleanup`/`quiesceStreams` provide a separate local-only logout hook.
Logout invokes it **before** POST /auth/logout, aborting streams without disposing
the CSRF/account scope needed for logout itself. It never sends cancellation with
a session that is being invalidated. Successful logout/confirmed expiry discards
all private state as before. Failed logout can leave the account active with an
explicitly retryable, locally aborted generation; it does not restart a provider.

### Mid-stream session failures and backend contract limitations

The current backend checks the captured session/account at startup, on a periodic
heartbeat and before persistence. Revocation can arrive as generic `cancelled` or
`unexpected` SSE errors, rather than a dedicated auth code. These errors and an
ordinary interrupted stream trigger a read-only `/auth/me` confirmation. Only 401
confirms expiration and emits the existing cleanup signal. A valid session or an
unavailable probe preserves the original safe generation failure; disconnects are
never assumed to mean expiration. Explicit SSE `unauthenticated` is also supported.
Provider credential errors retain `authentication` and never trigger this probe.

No backend changes were needed. Remaining limits are the backend's generic
revocation code/heartbeat latency and acknowledgement-only cancellation semantics.
When the confirmation endpoint is unavailable, the client cannot prove expiry;
it reports interruption without replaying a provider. Local abort and logout do
not claim remote provider cancellation. Provider work accepted before disconnect
may still incur cost; backend session/persistence enforcement remains authoritative.

### Step 7 changed files and tests

- Resource adapter: `app/routes/generate.ts`, `app/lib/api/generation.server.ts`.
- Transport: `app/lib/api/client.server.ts` (Accept and safe generation-code support).
- Browser streaming: `app/features/chat/streaming/generation.ts`, `codes.ts`,
  `features/conversations/hooks/useConversationManager.ts`, `chat/hooks/useChat.ts`,
  `chat/ChatPanel.tsx` and English/Chinese cancellation messages.
- Lifecycle: `lib/auth/session-lifecycle.ts`, `lib/auth/LogoutProvider.tsx`,
  `lib/auth/response.client.ts` (disposed-response signal guard).
- Tests: `tests/authenticated-streaming.test.mjs`, `tests/sse.test.mjs`,
  `tests/e2e/authenticated-streaming.spec.ts`, and `tests/support/backend.mjs`.
- Documentation: `AUTH_TRANSPORT.md`.

The in-memory backend enforces generation/Stop sessions, CSRF and ownership; fake
provider statistics prove that rejected/expired/retried requests do not silently
replay paid operations. Tests cover cookies/errors, incremental byte delivery,
backpressure/abort, acknowledgement failures, current CSRF, explicit retries,
revocation before/during SSE/Stop, logout/account switching, late frames and
concurrent users. All providers and databases are mocked; no PostgreSQL or paid AI
API is used. There are no remaining active unscoped feature callers. Legacy library
fallbacks remain available for compatibility and must not be used by new routes.

## Phase 2C Step 8A: disposable full-stack infrastructure

See [FULLSTACK_TESTING.md](./FULLSTACK_TESTING.md) for the isolated PostgreSQL 17
harness, supported installation sequence, admin/bootstrap and approved test-only
MEMBER fixture, fake provider, safety checks, commands and cleanup behavior.
Step 8B extends the full-stack Playwright configurations to authenticated feature
and security tests using independent disposable identities.
No development database, existing volume, production auth behavior or schema
migration was changed by this infrastructure work.

## Development Strict Mode session lifecycle

React Router's default development client uses Strict Mode, which replays effect
setup/cleanup while retaining component state. A lifecycle created only once in
state cannot be reused after cleanup permanently aborts it. This previously left
CSRF initialization cancelled and the composer, New Chat and Logout disabled.

`ProtectedSession` now gives each effect setup its own live scope, replacing an
aborted initial scope. The setup publishes its scope through context in a guarded
microtask; a disposed setup cannot publish later. Cleanup always disposes the
scope owned by that setup. Expiration handlers use that same scope, and callbacks
captured by an old context cannot end a replacement session. Logout, expiration,
account-key changes and actual unmounts still cancel protected work immediately.

`CsrfProvider` tracks loading, ready, failed and disposed states. Tokens belong to
the lifecycle signal that initialized them; replacing the signal hides the old
token immediately. Disposed scopes never start initialization, and results from
cancelled requests are ignored. Initialization has a ten-second deadline. Genuine
failures show a localized error and an explicit reload action. Neither failure nor
reload replays a mutation or generation request, and tokens remain in memory.

Run `pnpm test:e2e:development` for focused Chromium checks using the actual React
development server on `127.0.0.1:54176` and the existing in-memory backend on
`127.0.0.1:4199`. The configuration disables local environment-file loading and
refuses to reuse existing servers. Run it separately from the ordinary browser
suite, which uses the same mock-backend port. No PostgreSQL or AI provider is used.

The development tests mount the real provider tree under Strict Mode and control
CSRF completion to exercise replay, stale success/failure, account switching,
unmount and expiration cleanup, and localized recovery. An SSR login/refresh/logout
test verifies that typing, New Chat and Logout become available. This supplements
the existing production-build browser coverage, which cannot reproduce development
effect replay. The test-only provider harness is outside the application routes.
