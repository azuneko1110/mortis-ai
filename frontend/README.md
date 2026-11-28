# Mortis AI frontend

## Overview and technology stack

React Router v7 Framework Mode with SSR, React, strict TypeScript, Vite, Tailwind
CSS v4, i18next, and lucide-react. Use Node 24 and pnpm 10.13.1, pinned in
[package.json](package.json). Spring Boot owns private persistence and AI generation;
see the [backend reference](../backend/README.md) for its configuration and APIs.
[THEME.md](THEME.md) is the separate design-system reference.

The browser uses its own origin for pages, authentication, and feature resources.
React Router loaders/actions relay requests to the private Java backend. There is
no JWT, browser token store, frontend database, or independent frontend login session.

## Project structure

| Path                                 | Responsibility                                                                                             |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `app/root.tsx`, `app/routes.ts`      | SSR document, language/error boundary, explicit route registration                                         |
| `app/routes/`                        | Login, protected pages, auth and feature resource handlers                                                 |
| `app/lib/api/`                       | Server transport, runtime DTO adapters, browser mutation and SSE relay helpers                             |
| `app/lib/auth/`                      | Guards, auth resources, CSRF, account lifecycle, logout, safe return paths                                 |
| `app/features/`                      | Chat, conversations, characters, memories, state, summaries, lore, portraits, search/export, legacy import |
| `app/components/`                    | Shared controls, dialogs, and desktop/mobile shell                                                         |
| `app/i18n/`                          | Request-owned language instances, preferences, English/Chinese resources                                   |
| `app/app.css`, `public/`             | Semantic styling and static assets                                                                         |
| `tests/*.test.mjs`                   | Node unit/contract tests with mocks                                                                        |
| `tests/e2e/`, `tests/development/`   | Production-build browser regressions and real dev Strict Mode tests                                        |
| `tests/fullstack/`, `tests/support/` | Disposable real-stack specs, isolation harness, synthetic fixtures                                         |

Register route modules in `app/routes.ts`; generated types in `.react-router/` must
not be edited or committed. `react-router.config.ts` enables SSR. Production output
is `build/client` and `build/server`; dependencies, builds, reports, and test artifacts
are ignored. Feature providers share loader data and ephemeral work, not a second
persistent copy of characters or messages.

## Local development

From the repository root, enter `frontend/` and select Node using `.nvmrc`:

```sh
cd frontend
nvm install
nvm use
# If pnpm is not already available:
corepack enable
corepack prepare pnpm@10.13.1 --activate
pnpm install --frozen-lockfile
pnpm dev
```

Open `http://localhost:5173`. Follow [backend setup](../backend/README.md#local-development-setup)
and its explicit installation/verification procedure first. Backend startup validates
migrations; restarting it does not automatically install an uninitialized database.
For private loopback HTTP, the backend requires `SESSION_COOKIE_SECURE=false` with
an explicit loopback bind. Production retains Secure cookies and HTTPS.

`BACKEND_API_URL` is server-only, default `http://127.0.0.1:8080`. Vite reads
`frontend/.env` in development; create it from `.env.example` only if needed, without
overwriting existing configuration. Export the variable for `pnpm start`; the
production server does not automatically source `.env`. Never prefix it with
`VITE_` or put DB passwords/provider keys in frontend environment files. Backend
secrets are configured separately. The comment calling the API unauthenticated
in `.env.example` is historical; the API requires Spring sessions.

## React Router SSR architecture

```text
Browser → same-origin React Router loader/action/resource
        → request-scoped native fetch client → Spring Boot → PostgreSQL/provider
```

Loaders supply authoritative characters/conversations/history. Fetchers/forms handle
CRUD; successful actions revalidate route data. Backend UUIDs/timestamps, validation,
ordering, ownership, character detachment, and conversation cascades are authoritative.
Runtime adapters reject malformed responses and map backend USER/ASSISTANT roles to
frontend roles. API failures never fall back to old browser histories.

### Server transport contract

[client.server.ts](app/lib/api/client.server.ts) exports
`createApiClient(request, {baseURL?, timeout?})`. Create it inside each handler;
never cache clients, cookies, headers, promises, or authentication globally.

- `client.request(path, parse, options)` supports JSON `body` or multipart `form`
  (never both), method, cancellation, timeout, caller `csrfToken`, and optional
  `expectedStatus`. Preserve parsing/204 validation and use runtime DTO adapters.
- `client.raw(path, options)` leaves binary/conditional/SSE bodies unconsumed. A 304
  is allowed here; explicit Accept/conditional headers are allowlisted. Caller
  Cookie/Authorization overrides cannot replace the scope's authentication.
- `client.responseHeaders(existing?)` appends collected Set-Cookie fields and
  preserves route headers for React Router `data(...)` responses.
- `client.respond(response)` preserves an unconsumed Response body/status and
  finalizes its headers, including redirects and failures, without buffering.

Forward only the exact `MORTIS_SESSION` cookie. Empty, invalid, or duplicate session
cookies are omitted; unrelated browser cookies and Authorization are not forwarded.
The incoming cookie snapshot is immutable: backend rotation is collected for the
browser, not added to a hidden cookie jar. A subsequent browser request gets a new
scope. Configured origin restrictions and redirect rejection prevent arbitrary
credential destinations. Ordinary requests default to a ten-second timeout.

Await every backend request before finalizing, including sibling failures in parallel
reads. Finalize once, before returning/streaming a body; no further calls or header
changes are permitted. Keep Set-Cookie headers separate using `getSetCookie()`;
never comma-join/split or flatten them into an object. Preserve Cache-Control,
Content-Type, Content-Language, Vary, Location, and error cookies. Route `headers`
exports use `authHeaders` to carry loader/action/error cookies into SSR documents.
`ApiError.retryAfter` must be propagated explicitly by the route.

Response shapes follow the committed [REST contract](../api/README.md). `pnpm api:types`
regenerates `app/lib/api/schema.generated.ts` from `../api/openapi.json` (`pnpm api:check` in
CI), and `tests/api-contract.test.mjs` keeps the e2e fixture backend faithful to it.

Legacy `apiRequest` and optional unscoped helper fallbacks remain for compatibility;
they cannot authenticate an incoming browser request and must not be used for new
protected handlers. The transport neither redirects nor fetches tokens/retries.

## Authentication and security

### Same-origin authentication resources

These public resource routes sit outside the protected layout. Spring Security
remains the session/CSRF authority; resources validate contracts and allowlist data.

| URL            | Method | Request / success                                                                         |
| -------------- | ------ | ----------------------------------------------------------------------------------------- |
| `/auth/csrf`   | GET    | Existing cookie if present; 200 `{token,headerName,parameterName}` and any session cookie |
| `/auth/login`  | POST   | JSON `{email,password}`, cookie, X-CSRF-TOKEN; 200 safe user and rotated cookie           |
| `/auth/me`     | GET    | Cookie; 200 safe authenticated user or 401                                                |
| `/auth/logout` | POST   | Cookie and X-CSRF-TOKEN; exactly 204 with cookie deletion                                 |

Resources are no-store, support HEAD for GET endpoints, and reject other methods
with 405/Allow. Login accepts JSON only, trims email, preserves password whitespace,
and returns `{id,email,displayName,role,status}` without credentials/session internals.
Missing caller CSRF is locally rejected; invalid supplied tokens reach the backend.
Errors contain safe `{code}`: 400 invalid_request, 401 invalid_credentials (login)
or unauthenticated, 403 csrf_invalid/forbidden, 429 with Retry-After, 502 for invalid
upstream contracts, 503 for unavailable connections/timeouts. Error cookies survive.

`/login` initializes CSRF, submits once, fetches fresh CSRF after session rotation,
then `/auth/me`, and navigates with a fresh document. Passwords clear after attempts;
credentials and tokens stay transient. `safeReturnTo` accepts only safe local page
paths; external/protocol-relative URLs, encoded escapes, controls, backslashes, and
login/auth/resource loops fall back to `/`. Login itself has no guard redirect loop.

The HttpOnly `MORTIS_SESSION` cookie is owned by Spring Session JDBC: host-only,
Path=/, SameSite=Lax, Secure by default. Never copy session cookies into loader JSON,
logs, localStorage, sessionStorage, or a global store. The frontend does not change
cookie security attributes. ADMIN has no private-data ownership bypass.

### Independent guards and caller CSRF

Use `protectedLoader(request, callback)` for each protected page loader, including
children. It verifies `/api/auth/me`, passes the same scoped client/account to reads,
awaits parallel work and preserves collected cookies. Session 401 redirects to safe
`/login?returnTo=...`; backend unavailability returns 503, not a login redirect.
`safeError` rethrows `ApiAuthError`, preventing empty successful protected data.

Use `featureRoute(request, run, failure)` independently on actions/resources. It
checks the session before feature data, returns safe data/JSON failures rather than
HTML redirects, and requires caller CSRF on unsafe backend methods. A request
X-CSRF-TOKEN header takes precedence over an explicitly translated form `_csrf`.
Never silently fetch a token server-side to authorize an arbitrary mutation.

| Entry points                                                                                       | Protection                                                   |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Layout, home/deep links, settings, import, character library/new/detail/edit                       | Independent page loaders                                     |
| Character memories/lore/state, conversation summary                                                | Independent loaders and mutation actions                     |
| `/resources/mutations`, `/resources/chat-search`                                                   | Independent feature boundary                                 |
| `/resources/portraits/:characterId/:expression`, `/resources/conversations/:conversationId/export` | Independent feature boundary, including binary reads         |
| `/resources/generate` POST and DELETE                                                              | Independent session/CSRF checks before SSE or Stop           |
| Login, root language loader, static assets                                                         | Intentionally public                                         |
| `/auth/*`                                                                                          | Dedicated auth contracts, backend session/CSRF as applicable |

Layout checks cannot protect children/actions/resource routes that run independently
or in parallel. Backend ownership checks remain authoritative. Binary resources use
the shared transport and preserve image/download/ETag/language/privacy headers;
portrait 304 retains cookies and private revalidation, exports remain no-store.

`CsrfProvider` initializes `/auth/csrf` for the mounted account, holding its token in
memory. `CsrfForm` supplies it to router forms; active JSON mutation callers pass
it to browser helpers. `mutate` has an explicit browser-initialization fallback
when called without a token; it never retries a failed operation. No feature action
initializes CSRF. Missing tokens block submission. A csrfInvalid rejection clears
the mounted token and requires explicit reload, without replaying the mutation.

Application 401 is distinct from provider authentication/permission failures.
Feature session failures use `X-Mortis-Auth: expired` and an unauthenticated error;
`response.client.ts` emits `mortis:auth-expired`. Permission/CSRF are distinct 403s;
rate limits retain Retry-After. Native portrait failures probe `/auth/me` before
assuming expiry, preserving normal missing-image fallback. Focus/pageshow also
revalidates protected reads; no unsafe operation is replayed.

### Logout, account isolation, and Strict Mode

`ProtectedSession` is keyed by SSR account ID around CSRF/logout/feature providers
and outlet. Confirmed logout or session expiration synchronously hides private UI,
disposes the account signal/registered cleanup, unmounts protected state and replaces
the document with login. This clears drafts, retry/request refs, partial messages,
search/download work, previews, and character state while keeping persisted data.
Account changes remount the entire boundary. Late callbacks cannot navigate,
revalidate, emit expiry, or update a replacement account. `pagehide` hides/disposes
private UI; BFCache restoration reloads through SSR guards before revealing data.

Desktop/mobile Logout share a synchronous duplicate-submit lock. Logout first
quiesces local streams while retaining the scope/CSRF needed for POST. Only backend
204 confirms success. A failure permits cleanup only if an independent no-store
`/auth/me` returns 401; it reports expiration, not successful logout. Otherwise show
a safe localized failure and allow explicit retry; invalid CSRF requires reload.
A new anonymous CSRF session on the login page is not the invalidated session.

React development Strict Mode replays effect setup/cleanup with state retained.
Each `ProtectedSession` setup must own a live scope, create a replacement for an
aborted one, and publish it through guarded context state. Cleanup must dispose
its owned scope; never revive a disposed AbortSignal or remove disposal to avoid
replay. Current publication uses a guarded microtask without render-time state updates.
CSRF results belong to the initializing signal; stale success/rejection is ignored.
Loading/ready/failed/disposed are explicit; a ten-second deadline or genuine failure
shows localized error/reload recovery. Do not disable Strict Mode or add global state.

## Characters and conversations

The character create/edit form includes optional **Example Dialogues** below System
Prompt, localized in English and Simplified Chinese. Add/edit/remove up to ten
ordered user/character pairs; each field is nonblank and limited to 1000 characters.
The section shows the current count and validation errors. Older cards default to
no examples. Existing character APIs preserve examples; submitting an empty list
clears them. Legacy import preserves the optional field and old snapshots remain
compatible. Conversation export is a transcript, not a character-card export.
Assistant replies in character conversations recognize standalone `*narration*`
paragraphs as transparent italic blocks, separate from dialogue bubbles. Inline emphasis, code blocks, incomplete
asterisks and other Markdown remain literal; chat does not use a general Markdown
renderer. Structured action/thought/narration segments use the same visual distinction.
User text stays literal in neutral bubbles; generic chats do not parse narration. Streaming and loaded
history share presentation logic without rewriting stored content. Consecutive dialogue
paragraphs share a bubble, with one avatar and timestamp for the entire message.
Streaming waits for a paragraph boundary or completion before classifying italic text.
Chat colors are centralized in `app/app.css`: dialogue uses `#7F68BB` with white text;
narration uses `#6F6A7D` in light mode and `#B8B1C8` in dark mode. The Send button
keeps its independent `#9985CF` accent. User bubbles adapt to dark mode.
The compact composer preserves multiline/IME handling and uses a
localized character-name placeholder when available.

The backend uses bounded, untrusted demonstrations to guide tone without adding
fake messages to history; see [prompt and persistence rules](../backend/README.md#character-system).
The backend validates schema V19 before serving HTTP. For an older installation,
follow the [explicit upgrade procedure](../backend/README.md#explicit-installation-and-upgrades)
with writers stopped and backups verified. Use disposable databases for test harnesses.

- Character/library CRUD, portraits, initiative, expression settings, lore, memory,
  relationship/mood, and conversation summaries use server-backed routes. See
  [backend feature contracts](../backend/README.md#character-system) for bounds,
  opt-ins and costs. Live, confirmed and historical replies use UTF-16 ranges supplied
  by the backend. React slices the original text and owns bubble grouping, paragraph
  spacing and accessibility. Older servers without presentation data use the
  compatibility reader. [Message presentation contract](../backend/README.md#message-presentation-and-streaming)
- Selection uses `/?conversation=<UUID>`; search targets add `&message=<UUID>`.
  History uses bounded Older/Newer/Latest windows, not full-list hydration.
  After the started event, history and sidebar recency refresh while deltas continue to render. Confirmed messages reconcile by backend ID. Character deletion
  detaches conversations; conversation deletion removes messages.
- Search is explicitly submitted against persisted text. Menus export complete
  Markdown/JSON independently of visible history. Downloads validate decoded byte
  count (`X-Export-Bytes`) and the 64 MiB limit before creating a Blob; failed or
  truncated responses never become successful downloads.
- Portraits use private resource URLs, revision/revalidation, DEFAULT identity and
  optional mood variants with icon fallback. Preview object URLs are revoked.
- Enter sends, Shift+Enter inserts a newline, IME confirmation does not submit.
  Drafts and pending requests are per conversation and memory-only.

### UI language and design

Settings supports AUTO, ENGLISH, SIMPLIFIED_CHINESE. The root resolves UI language
from `mortis-ai.ui-language` cookie and Accept-Language; each SSR request owns an
i18next instance and hydration starts with the same language. AUTO follows ordered
browser preferences and languagechange; all zh variants use Simplified Chinese,
unsupported preferences fall back to English. Manual choices override detection.

The preference cookie is Path=/, SameSite=Lax, one year, Secure on HTTPS. Without a
cookie, valid old `en`/`zh-CN` LocalStorage preference migrates once to the cookie;
a cookie wins over stale storage. Cookie blocking limits persistence. No active
chat/auth data uses browser storage. Add typed UI keys to both locale JSON files;
UI language changes preserve messages and mounted drafts, not model language.
Documents are private/no-store and vary on Cookie/Accept-Language.

Follow [THEME.md](THEME.md) for tokens, native selects, component styling, responsive
layout and accessibility. Native dialogs/disclosures, visible focus, translated
accessible labels, focus restoration, motion preferences and mobile drawer behavior
remain required. Automated keyboard tests complement manual screen-reader/IME review.

## Legacy import and compatibility

`/import` is protected and reachable directly, not through the sidebar. Use the
same browser profile and exact origin (host and port) that stored the old data.
Opening the page reads nothing: choose Preview browser data, review counts/policy,
check confirmation, then Import confirmed data. Original data is always preserved;
there is no automatic migration, incremental sync, merge, or deletion of source data.

Only version-1 `mortis-ai:characters:v1` and `mortis-ai:conversations:v1` stores are
supported. Either can be absent if references permit; corrupt/unsupported stores
are errors, not empty fallbacks. Preview is immutable temporary UI state.

- Max 2 MiB UTF-8 source/submission; 100 characters, 500 conversations, 5000 messages.
- Unique nonblank source IDs ≤128 characters; valid fields, avatars/roles, no NUL.
- All relationships must exist in the snapshot; orphan references are rejected.
- Canonical ISO millisecond dates in supported years 0001–9999 must fit conversation
  timelines; actual boundary validation is in `features/legacy-import/snapshot.ts`.
- Existing normalization applies to character/title fields; message text is literal.

The `legacy.import` BFF mutation forwards session/CSRF to `/api/v1/imports/legacy`.
Backend validation is independent. It atomically remaps IDs, preserves ownership
under the authenticated user, inserts data and a durable receipt, and retains
message source order on timestamp ties using microsecond adjustments. Receipt
mappings must match every submitted source before UI confirmation.

Canonical SHA-256 fingerprints and owner-scoped source-ID uniqueness provide
201/new and 200/replayed results for identical retries, including lost responses.
Overlap with a different snapshot returns 409 legacy_import_overlap. Receipts
survive deletion as tombstones; replay never resurrects deleted targets. Different
users may import the same snapshot independently. Never remove receipts to force
reimport or silently assign data to ADMIN. Imported assistant text is historical
data, not evidence of a provider-generated reply; exports are not this import format.

Validation/database failures roll back the entire import. For ambiguous network
success, deliberately retry the unchanged preview; do not change source IDs to
circumvent overlap. Leaving the page cannot undo a committed transaction. Oversized
or invalid data needs reviewed repair of a backup, not partial import. Language
preferences are separate from legacy chat import.

## AI generation, SSE, Stop and Retry

The browser POSTs `{conversationId,requestId,content}` to `/resources/generate` with
the mounted CSRF token. The resource authenticates and relays `{requestId,content}`
to `/api/v1/conversations/{id}/generate` using `client.raw` and Accept text/event-stream.
No browser-authored role/persona is accepted. Spring persists USER once, streams
provisional text, and commits only a valid completed ASSISTANT. Event names are
started/delta/completed/error with conversation/request IDs and authoritative DTOs.

The relay reads incrementally with backpressure, preserves bytes/order/language,
uses private/no-store/no-transform and `X-Accel-Buffering: no`, and finalizes cookies
before streaming. Incoming abort, reader cancellation, and a 200-second upper
transport deadline cancel upstream reading without sending a DELETE. Early errors
are safe JSON status responses; response headers never change mid-stream.

Explicit Stop aborts local reading, discards partial output, and sends one
CSRF-protected DELETE to `/resources/generate` with the same conversation/request IDs.
Only backend 204 is acknowledged; pending, acknowledged, and unconfirmed states
remain distinct. That acknowledgement does not prove physical provider cancellation,
zero billing, or rollback of an already committed response. Failure is not success;
Stop is never auto-retried and Retry waits for its pending acknowledgement.

Explicit Retry preserves original request ID/content and saved USER. Completed
receipt replay makes no new provider call; newer turns/changed content can make a
retry stale. Auth/permission/CSRF rejection removes retry eligibility. Drafts clear
only after started acknowledgement; refreshing does not regenerate missing replies.
Ordinary SPA selection keeps work bound to its original conversation; account
cleanup aborts readers and suppresses late events/finalizers. No paid operation is
automatically replayed on reconnect, CSRF refresh, login, logout failure, or expiry.

Generic cancelled/unexpected/interrupted streams probe `/auth/me`; only confirmed
401 expires the account. An unavailable probe preserves a safe stream failure,
not proof of expiry. Provider credential errors never trigger session redirects.
Logout quiescence aborts local streams without sending cancellation using a session
being invalidated. A failed logout can retain a locally aborted retryable turn;
local cleanup does not claim remote generation cancellation. See
[backend generation semantics](../backend/README.md#conversation-and-ai-generation).

## Basic relationship progression

The Relationship card includes an accessible native switch for free deterministic
progression, localized in English and Chinese. It uses the existing Save Bar and
atomic Character State PUT with relationship/emotion/settings versions. Drafts are
unsaved until confirmation; failures/conflicts retain edits, Refresh confirms their
discard, and Reset returns progression to disabled. The backend distinguishes saved
`basicProgressionEnabled` from `basicProgressionEffective`: OFF pauses a saved true
preference without changing mode. MANUAL and LLM_ASSISTED never authorize recurring
paid evaluation. Existing and new characters remain disabled by default.

A verified completed SSE response emits a character/account-scoped invalidation.
The current header entry performs at most three authoritative state reads: immediate,
then 1.5s and 2.5s later while effective. Duplicate completion IDs are suppressed;
switching characters/accounts aborts pending reads. No requests are issued per token,
no rewards are inferred, and read failures remain quiet without affecting chat.
An open Events panel updates its current relationship and refreshes eligibility on
confirmed reads, preserving scenes, attempts, uncertain retries and completion
receipts. Versions/request ordering reject older responses. Reopening the panel
always reads fresh state. A worker exceeding the finite window needs reopening or
explicit Refresh; there is no continuous polling. The default production event catalog remains
empty; the explicitly configured First Practice Together pilot uses this same UI.
Scores never auto-promote Stage.

See [backend policy and consent contract](../backend/CONVERSATION_PROGRESSION.md).

## Testing

All commands below are instructions, not permission to test against real data.
From `frontend/`, install Chromium once with `pnpm exec playwright install chromium`
(`--with-deps` for Linux system dependencies). Run browser suites sequentially;
they share builds and/or fixture ports. Do not reuse developer services.

| Command                                                                  | Purpose                                                                         |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `pnpm test`                                                              | Node built-in runner with TypeScript stripping; mocked contracts and pure logic |
| `pnpm typecheck`                                                         | React Router type generation and strict TypeScript                              |
| `pnpm lint` / `pnpm lint:fix`                                            | ESLint; warnings fail / apply fixes                                             |
| `pnpm format:check` / `pnpm format`                                      | Check / write Prettier formatting                                               |
| `pnpm i18n:check`                                                        | English/Chinese nested key/type parity, no translation generation               |
| `pnpm build` / `pnpm start`                                              | Build client/server bundles / serve the production build                        |
| `pnpm test:e2e`                                                          | Production SSR frontend with in-memory REST/SSE/auth fixture                    |
| `pnpm test:e2e:ui` / `pnpm test:e2e:headed`                              | Interactive / visible browser regression runs                                   |
| `pnpm test:e2e:development`                                              | Actual development server and Strict Mode provider regressions                  |
| `pnpm test:e2e:fullstack` / `pnpm test:e2e:xai`                          | Real disposable stack with fake OpenAI / xAI                                    |
| `pnpm fullstack:check` / `pnpm fullstack:smoke` / `pnpm fullstack:serve` | Harness preflight / startup smoke and cleanup / retained disposable run         |

Node tests cover scoped cookies/headers, auth resources/guards, concurrency,
CSRF/error distinctions, logout, imports, SSE parsing/replay/late events, translations,
and mocked isolation helpers. No database/provider is required by this tier.

Ordinary Playwright uses one worker, backend fixture `127.0.0.1:4199`, frontend
`127.0.0.1:4173`, and never reuses servers. It builds production assets and resets
synthetic data between tests. Reports/failure traces/screenshots use ignored
`playwright-report/` and `test-results/`; optional theme captures also use test output.
Strict Mode checks use a real dev server at `127.0.0.1:54176` and mock backend 4199,
with local env-file loading disabled. They mount actual providers under StrictMode
and verify replay, late success/failure, expiry/unmount/account cleanup, localized
recovery, deadline/reload, and editable composer/New Chat/Logout after SSR hydration.
Production-build tests alone cannot exercise development effect replay.

[Frontend CI](../.github/workflows/ci.yaml) runs frozen install, formatting, types,
lint, Node tests, translation parity and production browser regressions. It uploads
failure artifacts for seven days and cancels superseded runs. Development/full-stack
suites are separate commands, not current CI steps. GitHub branch protection must
be configured separately to require the PR checks job.

### Disposable full-stack environment

Production Docker images behind local Caddy HTTPS have a separate guarded
[verification harness](../deploy/README.md#isolated-https-verification), reusing
these full-stack specs with Secure cookies and per-run certificate trust. It also
documents the production proxy boundary and regression coverage. The HTTP harness
below remains available for direct loopback testing.

Never use the real development database, existing volume, real credentials or
paid provider APIs. The harness is [fullstack.mjs](tests/support/fullstack.mjs),
with safety logic in [fullstack-isolation.mjs](tests/support/fullstack-isolation.mjs).
It starts real Spring Boot and React Router SSR through `server/index.mjs` with deterministic local providers,
without reading development `.env`, invoking Compose or reusing services.

Requirements: Node 24/pnpm 10, Java 25 in JAVA_HOME, local Docker with a Unix-socket
context, installed dependencies, and capacity for first-run artifact/image downloads.
From the repository root, use a clean environment (PATH must include the tools):

```sh
export JAVA_HOME=/path/to/java-25/Contents/Home
# Static plan only; starts nothing and cannot prove Docker's live state.
env -i PATH="$PATH" HOME="$HOME" JAVA_HOME="$JAVA_HOME" \
  MORTIS_FULLSTACK_DISPOSABLE=1 MORTIS_FULLSTACK_FIXTURE_USERS=jdbc \
  node frontend/tests/support/fullstack.mjs --check
# Build/install/start/readiness/identity verification, then guarded cleanup.
env -i PATH="$PATH" HOME="$HOME" JAVA_HOME="$JAVA_HOME" \
  MORTIS_FULLSTACK_DISPOSABLE=1 MORTIS_FULLSTACK_FIXTURE_USERS=jdbc \
  node frontend/tests/support/fullstack.mjs --smoke
# Keep disposable services alive; Ctrl-C runs guarded cleanup.
env -i PATH="$PATH" HOME="$HOME" JAVA_HOME="$JAVA_HOME" \
  MORTIS_FULLSTACK_DISPOSABLE=1 MORTIS_FULLSTACK_FIXTURE_USERS=jdbc \
  node frontend/tests/support/fullstack.mjs --serve
# Each Playwright configuration supplies the explicit disposable/JDBC opt-ins.
env -i PATH="$PATH" HOME="$HOME" JAVA_HOME="$JAVA_HOME" \
  pnpm --dir frontend test:e2e:fullstack
# Run separately, after the OpenAI suite has stopped:
env -i PATH="$PATH" HOME="$HOME" JAVA_HOME="$JAVA_HOME" \
  pnpm --dir frontend test:e2e:xai
```

Each run has a UUID-derived `mortis-fullstack-<id>` container and
`mortis_fullstack_<id>` database, PG17/pgvector image, 512 MiB **tmpfs-only** data,
no named/anonymous/host volume, and a random loopback PostgreSQL port (not 5432/5433).
Other dedicated loopback defaults:

| Service       | Port  | Override                         |
| ------------- | ----- | -------------------------------- |
| SSR frontend  | 54174 | `MORTIS_FULLSTACK_FRONTEND_PORT` |
| Backend       | 58089 | `MORTIS_FULLSTACK_BACKEND_PORT`  |
| Fake provider | 54198 | `MORTIS_FULLSTACK_PROVIDER_PORT` |
| Readiness     | 54175 | `MORTIS_FULLSTACK_READY_PORT`    |

Ports must be distinct, free, and 20000–65535. `MORTIS_FULLSTACK_LLM_PROVIDER=xai`
selects the fake xAI fixture; default is openai. Remote Docker contexts, unknown
MORTIS settings, and ambient DB/provider/runtime override variables fail closed.
Do not weaken these checks to accommodate a development environment.

Before each installation command, live preflight verifies exact created container
ID, labels, image, tmpfs mounts, loopback mapping, JDBC target, PG major version,
DB/user identity and run marker. The public schema must initially be empty.
It runs prepare → bootstrap → backfill → finalize → upgrade-security → verify-security → upgrade-schema → verify-schema
against only that proven target. Backend readiness uses CSRF, not private anonymous
data. Frontend readiness checks SSR assets, auth routes, and interactive login.

Account A uses the supported protected-file ADMIN bootstrap. Account B and the pool
of fresh ADMIN/MEMBER test pairs use the approved test-only JDBC fixture with the
production encoder. There is no production second-user creation API. Tests claim
fresh pairs atomically; retries/restarts cannot reuse claimed accounts. Fixture-only
session expiry requires a private capability and rechecks disposable provenance/
synthetic account identity; it adds no production endpoint or auth bypass.

Fresh credentials/fixture IDs and capability stay in a private identities manifest;
directories use 0700 and secret files/logs 0600. Never publish identities or raw logs.
Sessions/CSRF stay in memory. Readiness checks same-origin login, rotation, user,
fresh CSRF, A-owned data and B's denied access. Fake providers support incremental
SSE, deterministic delay, `[provider-failure]`, `[stream-failure]`, and disconnects.

Normal exit, SIGINT and SIGTERM stop tracked children and remove only the exact
created container after renewed ownership/mount checks (`docker rm -f`, never `-v`).
Private temporary files are removed only after marker/owner/path checks. Unknown or
mutated resources cause cleanup refusal/error, not broad deletion. SIGKILL/crash can
leave resources: inspect the exact run identity before manual recovery; never use
Docker prune, volume deletion or Compose cleanup. Failures retain private logs in
0700 `mortis-fullstack-diagnostics-*` directories; check before sharing and retain
only as needed. No generic destructive cleanup command is safe to recommend.

Real-stack coverage includes auth/ownership/ADMIN isolation, unsafe-method CSRF,
CRUD/import/search/portraits/exports, optional context features, receipt replay,
SSE/Stop/Retry and expiry/logout during streams. Tests use loopback HTTP/fake models,
not production TLS/Secure-cookie behavior or qualitative live model evaluation.
Fixture-driven expiry is not a real wall-clock timeout wait. Stop 204 establishes
acknowledgement only. The smoke command verifies infrastructure, not the full suite.

## Production configuration and safety

Build with `pnpm build`, then serve with `pnpm start`; export BACKEND_API_URL in the
SSR runtime. The custom launcher in `server/index.mjs` uses the official React
Router Express adapter. Direct HTTP serving is loopback-only. Production Compose
sets `PUBLIC_ORIGIN` to the canonical HTTPS origin; application traffic must come
from the Docker-resolved `caddy` peer with matching forwarded scheme/host. Origin
validation remains enabled and arbitrary forwarded client headers are not trusted.
See the [proxy boundary](../deploy/README.md#frontend-reverse-proxy-boundary).
Keep backend credentials/keys off the client and preserve separate
backend installation/backup procedures in the [backend README](../backend/README.md).
Use one HTTPS browser origin with private frontend-to-Java connectivity. Keep
Spring's Secure/HttpOnly/SameSite cookie attributes, strip untrusted forwarded
headers at the proxy, and enforce appropriate request/body/rate limits.

Preserve no-store/private SSR and feature data, Vary Cookie/Accept-Language,
private portrait revalidation, separate Set-Cookie fields, and SSE flushing with
buffering/compression policies that do not delay events. Do not cache protected
HTML or expose fixture/reset/readiness endpoints in production. Preserve accessible
failure states when backend/auth initialization is unavailable; never show old
account data as a successful fallback.

There is no public registration/password-reset/account-management UI, distributed
quota/cost enforcement, or automatic paid retry. Backend coordination is single
instance. Unit/browser success does not certify production deployment, provider
permissions, privacy policy, cancellation billing, or cross-browser accessibility.

## Character events in Chat

Character-bound conversations expose **Character Events** in the header through
a speech-bubble button. Its badge reflects the highest-priority catalog status:
available (!), in progress (ellipsis), locked (lock), then completed (check).
An empty catalog shows the bubble alone. The responsive native dialog lists the backend's
locked, available, in-progress, and completed events. An empty production catalog
shows a normal empty state. A character-scoped summary read supports discovery on
Chat entry; story/detail reads still require opening the existing event interface.

`features/character-events` separates validated response/operation models, the
request lifecycle hook, the entry/dialog, and list/scene/result views.
`lib/api/character-events.server.ts` accesses the documented backend API through
`routes/character-events.ts`, a same-origin authenticated resource route. It reuses
request-scoped session/CSRF handling and the existing character-state endpoint.
Only event ID, definition version, epoch, attempt UUID, and optional choice ID are
accepted from the browser. Unknown fields, including rewards and target stages,
are rejected. No event content enters message persistence or generation endpoints.

The client reads current detail before starting or continuing. Pending operations
retain their original attempt UUID and choice in tab-local `sessionStorage`, scoped
by account and character. This stores identity only, never tokens, story content,
rewards, or authoritative state. Closing, rerendering, navigating, and reloading do
not silently create a replacement operation. An ambiguous response is reconciled
through GET detail; unresolved choices stay disabled and a retry resends the exact
identity. Browser storage must permit recording an intent before a mutation is sent.
A confirmed reset/version/attempt conflict does not automatically restart an event.

Completion displays the server's historical receipt and separately reloads event
summaries and current character relationship state. A failed state refresh leaves
the committed receipt visible and offers retry. Current state and the saved event
result are labeled separately. Requests are canceled on panel/character/account
disposal, and responses cannot update another character's panel. Server state
allows resume across conversations, page reloads, and conversation deletion.

The dialog uses existing lavender, surface, card, focus, narration, and button
styles, with 44px touch targets, keyboard focus trapping/restoration, scrollable
content, and mobile safe-area padding. Both English and Simplified Chinese UI
strings are bundled; authored event text is preserved in its supplied language.
Event content supports optional ordered narration/dialogue blocks with complete
`en` and `zh-CN` authored bundles. The UI selects one whole bundle using the resolved
UI language or the explicitly authored fallback (Chinese for the pilot). Titles,
blocks and choices switch together. UI translations do not translate story content.

Typed narration reuses `character-narration`; character speech reuses
`character-bubble` and its violet/white/10px design tokens. Both preserve line breaks
and wrap long text. Authored text is rendered literally, without HTML, Markdown
execution, punctuation-based speaker inference or the ordinary chat parser.
Legacy plain introduction/narration strings remain supported. Event content is
never persisted as ordinary conversation messages.

The pilot now advertises version 2 for new attempts and retains version 1 for
unfinished attempts. Completion receipts snapshot typed outcome bundles; legacy
receipts retain their original plain text. The UI preserves the advertised/pinned
version in attempt/choice retries and renders either format. Reset remains the
existing epoch boundary. See the [typed content and compatibility contract](../backend/CHARACTER_EVENTS.md#structured-authored-content-step-6b).

Mocked event browser tests use the isolated in-memory backend. The actual authored
First Practice Together pilot also has a separate real-stack check:

```sh
# From the repository root, using the same clean environment and prerequisites as above.
env -i PATH="$PATH" HOME="$HOME" JAVA_HOME="$JAVA_HOME" \
  pnpm --dir frontend exec playwright test --config playwright.pilot.config.ts
```

The guarded harness creates one synthetic UUID-scoped character in its disposable
PostgreSQL database and enables only that pilot through explicit configuration.
The spec verifies chat-driven unlock, scene resume after reload, choice resolution,
retries, ownership, conversation deletion, Reset/replay and provider request counts.
The normal full-stack configuration excludes the pilot spec and keeps registration
disabled. No paid provider or personal database is used. See the
[pilot setup and content contract](../backend/CHARACTER_EVENTS.md#first-practice-together-pilot-step-6a).
The development sample retains its existing profile/flag/UUID requirements.
Automatic triggers, generated events, complex branching and user-facing authoring
remain outside this milestone.

## Character event availability hints (Step 6C)

Chat displays a compact, non-modal hint above the composer when the authenticated
Event API confirms an `AVAILABLE` event. It never infers eligibility from scores,
Stage, display names, or local progression estimates. Empty, locked, in-progress,
completed and unavailable catalogs produce no hint. Initial discovery performs one
summary read when entering a character chat. Switching conversations with the same
character retains that scope. Existing bounded post-generation state reads supply
confirmed-state invalidations; opening or refreshing the event dialog and completing
an explicit event operation also read current summaries. There is no timer-based
hint polling, per-token querying, new endpoint, or provider request.

`CharacterEventDiscovery` shares one summary reader between discovery and
`useCharacterEvents`. Concurrent consumers reuse the same GET. If confirmed state
changes while a GET is in flight, the reader coalesces invalidations into a follow-up
GET before publishing, preventing an older eligibility snapshot from overwriting
newer state. Character/account disposal aborts reads and suppresses late results.
A failure marks the catalog unconfirmed while retaining safe cached data; it is not
an empty-catalog result. Discovery fails quietly, while explicit dialog reads retain
normal error/retry feedback. Scene, receipt and uncertain operation identity remain
owned by the existing event hook and are never replaced by a hint refresh.

### Suppression and reset scope

The existing summary contract exposes the authoritative reset `epoch`, so no backend
or schema change is required. The hint identity is `(owner UUID, character UUID,
event ID, epoch)`. Definition-version changes alone do not cause a new notification.
An intentional Reset can yield a new hint once the server reports the event as
available in its new epoch. Scores or relationship versions never guess this epoch.

The bounded `mortis:event-hints:v1` localStorage entry holds at most **128 identity
tuples across owners**, containing only those four metadata values. No title, scene,
choice, transcript, score, reward or authentication token is stored. A generic hint
covers the current available batch and records those identities when offered;
therefore even an undismissed offer is not announced again immediately after reload
or character switching. Viewing the dialog also covers currently available events.
Maybe Later only removes the hint; it never changes event eligibility or progress.
Normal event gameplay remains accessible from the header after suppression.

Suppression is browser/origin-local, not a backend notification receipt. Clearing
storage, using another browser/device, or eviction from the 128-entry cache can
allow rediscovery. If storage is blocked or malformed, a bounded in-memory fallback
still suppresses within the current authenticated layout; reload may repeat an
offer. Simultaneous first offers across tabs are not transactionally deduplicated.
These are deliberate limits of the small frontend-only suppression policy.

### Dialog, layout and accessibility

View Event opens the existing Character Events dialog at its list. It does not call
the existing Start action (which would create an attempt). The player still clicks
Start event and then a backend-provided choice. Pending retries and pinned versions
are restored by the existing dialog. No duplicate viewer, automatic start, fabricated
chat message or transcript entry is introduced.

The hint uses existing card, border, lavender icon and button tokens with no shadow
or animation. Its inline, bounded-height scroll area sits above the composer rather
than covering it; short viewports keep composer controls visible. Appearing hints
never move focus or change drafts. The title has a polite, atomic announcement and
44px action targets retain the shared 6px button radius and focus styling. Keyboard
dismissal returns focus to the composer; View Event uses the existing dialog focus
management. English and Chinese hint strings follow the existing UI locale.

Unit tests cover scoped/bounded suppression, blocked storage, authoritative statuses,
shared reads, invalidation ordering, failures and disposal. Chromium covers discovery
after confirmed progression, all excluded statuses, dismissal/turns/reload/switching,
reset rediscovery, owner isolation, late responses, View without Start, keyboard and
mobile layout. The disposable pilot configuration verifies real chat-driven hints,
explicit starts, completion and reset rediscovery using local fake providers.

Step 6D should first specify an opt-in authored invitation/preview flow, including
localization, discovery boundaries, rate limits, consent, reset-aware suppression,
and server-validated attempt identity. Natural triggering, automatic starts and
LLM-generated introductions remain outside Step 6C.

## Contextual character invitations (Step 6D)

Character State adds a separate **Enable natural event invitations** switch. It is
false by default and participates in the existing atomic Save/Refresh/Reset flow.
OFF/MANUAL/LLM_ASSISTED do not grant invitation consent; enabling this preference
adds no AI calls and Reset disables it. Save errors preserve the unsaved draft.

The character-bound Chat shows server-authored narration and dialogue in the shared
Step 6C card slot. An invitation takes priority over generic hints; Maybe later
persists on the backend, preserves manual access through Character Events and changes no scores.
Accept explicitly opens the existing event dialog and starts its fixed server
attempt through the existing retry/reconciliation flow. No transcript messages are
fabricated. Generic hint suppression remains presentation metadata only.

The existing catalog BFF resource composes event summaries and the pending offer;
discovery/dialog share one reader. Invitation acceptance adds `invitationId` to the
existing sessionStorage operation identity; an uncertain write reconciles using
existing event detail and cannot create another attempt. A pending unrelated event
operation is retained. Dismiss sends only its offer ID and reconciles via GET.

Both locales use typed authored bundles and existing Chinese fallback, narration,
violet dialogue, 6px buttons and lavender focus styles. The card hides during
streaming/history loading, preserves drafts, adds no focus movement on appearance,
and provides 44px touch targets within its bounded mobile scroll area. Post-turn
checks remain finite when invitations are enabled even if scoring is OFF.

See [backend consent, bounds, limits and V19 operator procedure](../backend/EVENT_INVITATIONS.md).
`pnpm exec playwright test --config playwright.pilot.config.ts` runs the guarded
real-stack invitation flow with disposable PostgreSQL and a fake local provider.

## Gameplay explanations and invitation errors (Step 6F)

Character State distinguishes normal progression through registered character
progression events from the advanced manual stage override. Eligible conversations
may increase Familiarity and Trust; score thresholds alone never promote stages.
Existing manual controls and promotion minimums remain in place.

An empty event catalog explains that no events are currently assigned. Locked
cards use a general unmet-requirements explanation because the existing public
summary exposes no safe requirement details. No client thresholds or private story
content are inferred. Hint/invitation helpers explain that Maybe later does not
cancel gameplay or reduce scores, that available events remain accessible through
Character Events, and that invitation cooldowns still apply.

Invitation postponement preserves the existing BFF error classification. Stale
conflicts, authentication/permission failures, unexpected server errors and genuine
network failures stay distinct. A single authoritative catalog refresh follows the
request; no conflicting mutation is automatically retried. If refreshing removes
the invitation or fails, accessible feedback remains visible with a View event
recovery action. Both locales and existing mobile/keyboard behavior are covered by
focused tests. This refinement changes no backend contract, gameplay rules, prompt,
consent, persistence or timing policy.

## First-event pacing (Step 6G)

The existing promotion table now displays Acquaintance 10 Familiarity / 5 Trust;
Familiar 35/25 and Close 70/60 are unchanged in both UI languages. The backend
shares one promotion-minimum function between stage validation and the latest
pilot definition. The frontend keeps its existing static presentation table;
bilingual browser assertions and the isolated real-stack pilot check 10/5 without
adding API fields. New pilot attempts use v4; pinned v1–v3 attempts retain 10/10.
No score threshold automatically changes stage or starts an event.
