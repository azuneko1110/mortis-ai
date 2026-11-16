# Authentication Phase 2B: backend security

Backend authentication and ownership enforcement are implemented. This is **not a
public-deployment readiness declaration**. The existing React Router proxy does
not yet forward sessions/CSRF; the frontend cannot safely interoperate until Phase
2C. No anonymous compatibility path is provided. Invitations, registration,
password reset, user-management APIs, frontend account pages and usage quotas are
not implemented.

## Architecture and startup safety

- Spring Security uses email/password authentication through `DaoAuthenticationProvider`
  and the existing versioned Argon2id encoder. There is no JWT, HTTP Basic,
  generated default user, form-login redirect or external identity provider.
- Spring Session JDBC persists sessions in PostgreSQL. V14 adds `spring_session`
  and `spring_session_attributes`, session-ID/expiry/principal indexes and the
  cascading attributes FK. Session attributes contain a minimal serializable
  identity and Spring Security context, not a password hash.
- Normal startup validates Flyway checksums across **all three** migration
  locations, validates COMPLETE ownership, the initial administrator and ownership
  constraints, and requires V14. It does not automatically migrate, bootstrap or
  backfill anything. A servlet initializer validates readiness before HTTP starts;
  disabling Flyway fails startup rather than bypassing this check. The security
  filter chain is a required dependency of that initializer.
- Existing explicit maintenance commands still use an isolated non-web path with
  database confirmation and backup acknowledgement. No AI workers start there.

For an installation already completed through Phase 2A, **after verified backups**,
build the package and explicitly upgrade the security schema. These are operator
instructions; this work ran them only against disposable test databases.

```sh
cd backend
./mvnw --batch-mode --no-transfer-progress -DskipTests package
cd ..

java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=upgrade-security \
  --confirm-database=127.0.0.1:5432/mortis_ai --acknowledge-backup=true

java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=verify-security \
  --confirm-database=127.0.0.1:5432/mortis_ai
```

Replace the confirmation with the actual configured host/port/database. The CLI
reads existing datasource environment configuration; it does not load `.env`
automatically. Never pass passwords as arguments or print environment variables.
For a fresh/uninitialized installation, first follow the backup/prepare/bootstrap/
backfill/finalize procedure in [AUTH_PHASE_2A.md](AUTH_PHASE_2A.md), then upgrade to
V14. No historical migration has been edited. V14 is transactional and repeatable
through Flyway; failures do not imply successful installation.

After verification, normal startup is:

```sh
java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar
```

It requires the normal database environment configuration. Leave the application
private; completion is not an instruction to expose its ports publicly. Restoring
backups must preserve database/portrait consistency. Do not downgrade to the old
unauthenticated runtime against a multi-user database.

## Authentication API contract

All response bodies below are JSON. Authentication responses and CSRF tokens use
`Cache-Control: no-store`. Credentials and tokens must never be logged.

| Endpoint | Request | Success | Failure |
| --- | --- | --- | --- |
| `GET /api/auth/csrf` | Anonymous or authenticated; retain session cookie | 200: `{token, headerName, parameterName}` | Database/network failures fail closed |
| `POST /api/auth/login` | JSON `{email, password}`, session cookie, CSRF header | 200: `{id, displayName, email, role, status}`; session ID rotates | 401 `{code:"invalid_credentials"}`; 429 `{code:"login_rate_limited"}`, `Retry-After: 60`; invalid/missing CSRF is 403 |
| `GET /api/auth/me` | Authenticated session cookie | 200: same safe user fields | 401 `unauthenticated` |
| `POST /api/auth/logout` | Authenticated cookie and CSRF header | 204; invalidate server session and clear cookie | Missing authentication 401; invalid/missing CSRF 403 |

Email normalization is the Phase 2A ASCII/dotted-domain policy: strip surrounding
whitespace, lowercase with `Locale.ROOT`, retain original trimmed spelling, and do
not rewrite aliases/dots. Invalid credentials, unknown accounts and disabled
accounts have the same response. Disabled accounts still undergo password
verification before the generic failure. Input validation does not create
exceptions containing rejected password values; login DTO string rendering is
redacted. Unknown JSON fields/malformed JSON use the existing safe 400 response.

Safe user responses omit normalized email, password hash, security version and
session identifiers. Both roles have identical personal chatbot functionality.
Administrator role does **not** bypass private ownership.

Authentication/authorization filter errors use `application/problem+json`:

```json
{"status":401,"code":"unauthenticated","detail":"The request could not be authorized."}
```

`forbidden` is 403; `csrf_invalid` is 403. Owner-inaccessible resources use the
existing 404 `resource_not_found` response, without revealing their existence.
An unsafe request with an expired session can fail CSRF with 403 before it reaches
authentication; Phase 2C must distinguish these codes. There are no HTML login
redirects. Provider credential failures remain generation/provider errors and
must not be confused with an expired application login.

## Sessions, cookies and revocation

- Cookie name: `MORTIS_SESSION`; opaque, server-managed, HttpOnly, host-only,
  `Path=/`, `SameSite=Lax`. Secure is **true by default**, including behind an
  HTTPS reverse proxy even when the private backend connection is HTTP.
- Idle expiration: `SESSION_TIMEOUT`, default `30m`, using Spring Session's
  server-side expiration. No remember-me or separate refresh-token mechanism.
- `SESSION_COOKIE_SECURE=false` is accepted only with an explicit backend bind
  of `127.0.0.1` or `::1`. Use it only for private local HTTP development.
- Login invokes Spring's change-session-ID and CSRF authentication strategies,
  then explicitly saves the authenticated security context. Logout uses Spring
  Security's logout/session invalidation mechanisms.
- Every authenticated request rechecks ACTIVE status, role and `security_version`.
  A mismatch invalidates that session and returns 401. Revocation does not depend
  on a cached login-time status. Other sessions are rejected when next used.
- Queued/background provider work also checks the persisted session expiry and
  current account state. Identity rendering is redacted. Expired sessions are
  cleaned up by Spring Session JDBC's maintenance job.

The JDBC session tables contain sensitive serialized authentication state. Keep
database access, dumps and logs private. Future incompatible principal changes
may require invalidating existing sessions during deployment.

## CSRF integration

Spring Security's session-backed CSRF repository and default XOR/BREACH-aware
request handler remain enabled. There is exactly one session authority; a CSRF
token does not authenticate a user.

1. GET `/api/auth/csrf` and retain its Set-Cookie response.
2. Submit the returned `token` using the returned `headerName` (`X-CSRF-TOKEN`).
3. Include that header on **every unsafe request**, including login, logout,
   generation, Stop, uploads, imports and administrator maintenance.
4. Fetch a fresh token after successful login and after logout before another
   login. Login clears the previous CSRF token.

Tokens are session-specific; a token from another session is rejected. For
React Router forms, extract the hidden form token and forward it as a backend
header when rebuilding JSON or multipart requests. Do not put `_csrf` into strict
JSON DTOs. Prefer the header for file uploads.

**The frontend server must not silently fetch a valid token and attach it to an
arbitrary incoming mutation.** Forward the browser-supplied token. Otherwise the
proxy would defeat CSRF protection. Do not auto-retry paid generation after
session renewal or CSRF failures.

## Ownership and endpoint authorization matrix

All endpoints default to denied unless listed in the security chain. Root
character/conversation checks occur in services/repositories or scoped SQL, not
only in controllers. `CurrentUser` resolves the verified session identity; there
is no administrator fallback or client-controlled owner. The database retains
same-owner character/conversation constraints.

Paths below have prefix `/api/v1`. **Owner** means ADMIN or MEMBER accessing their
own resource, including validation of nested IDs.

| Endpoint | Methods | Required access |
| --- | --- | --- |
| `/characters` | GET, POST | Authenticated; owner-filtered list, server-assigned owner |
| `/characters/{id}` | GET, PUT, DELETE | Owner |
| `/conversations` | GET, POST | Authenticated; owner-filtered list, owned character reference |
| `/conversations/{id}` | GET, PUT, DELETE | Owner |
| `/conversations/{id}/messages` | GET, POST | Owner |
| `/conversations/{id}/messages/window` | GET | Owner; anchors belong to this conversation |
| `/messages/search` | GET | Authenticated; mandatory owner predicate in all scopes |
| `/conversations/{id}/export` | GET | Owner; JSON/Markdown share the same check |
| `/conversations/{id}/generate` | POST | Owner; authenticate before opening SSE/provider work |
| `/conversations/{id}/generations/{requestId}` | DELETE | Owner; scoped request key |
| `/characters/{id}/memories` | GET, POST | Owner; validate conversation provenance |
| `/characters/{id}/memories/{memoryId}` | PUT, DELETE | Owner and matching parent |
| `/characters/{id}/memory-settings` | GET, PUT | Owner |
| `/characters/{id}/memory-capabilities` | GET | Owner |
| `/characters/{id}/memory-embeddings/backfill` | POST | Owner; queued work rechecks session |
| `/characters/{id}/memory-extractions` | POST | Owner; source turns match owned character |
| `/characters/{id}/state` | GET, PUT | Owner |
| `/characters/{id}/state/reset` | POST | Owner |
| `/characters/{id}/state/evaluations` | GET, POST | Owner; source turns match owned character |
| `/conversations/{id}/summary` | GET, PUT, DELETE | Owner |
| `/conversations/{id}/summary-settings` | GET, PUT | Owner |
| `/conversations/{id}/summary-generations` | GET, POST | Owner |
| `/characters/{id}/lore` | GET, POST | Owner |
| `/characters/{id}/lore/{entryId}` | GET, PUT, DELETE | Owner and matching parent |
| `/characters/{id}/lore/preview` | POST | Owner |
| `/characters/{id}/portraits` | GET | Owner |
| `/characters/{id}/portraits/{expression}` | GET, POST, DELETE | Owner, including before conditional 304 responses |
| `/characters/{id}/portrait-settings` | PUT | Owner |
| `/portraits/cleanup` | POST | ADMIN; global storage maintenance |
| `/imports/legacy` | POST | Authenticated; owner-scoped receipts, inserts, overlap checks and replay |

The `/api/admin/**` namespace requires ADMIN, but no new platform administration
controllers exist. Unlisted paths remain denied. Registration, bootstrap HTTP
APIs, invitations and password-reset endpoints do not exist. All existing core
feature endpoints remain available to authorized users; none has an anonymous
compatibility exception.

Search cursors include owner identity in their binding. Export authorization runs
inside its snapshot transaction before creating a temporary file. Portraits use
private, revalidating cache directives. Imports use `(owner_id,fingerprint)` and
owner-specific source deduplication/advisory locks. Replay validates persisted
mappings and live resource owners; legitimate deleted targets remain tombstones.
Different users may independently import the same browser snapshot.

Relationship/mood/memory state remains per privately owned character across that
owner's conversations. Scoring, prompts, summary coverage and expression behavior
are unchanged. Character sharing is not implemented.

## SSE, retries and background work

- Streaming still uses authenticated **POST** generation and the existing
  started/delta/completed/error events. No EventSource/anonymous GET fallback.
- New stored generation keys are deterministically namespaced by authenticated
  user. The SSE request ID remains the original client ID. Existing owned legacy
  receipt IDs are recognized without rewriting them. IDs are not authorization.
- Completed replay avoids another provider call. Failed/cancelled Retry retains
  existing freshness/message semantics. Another user's conversation or receipt
  cannot be used for Stop, Retry or replay. Different users can use the same
  client request UUID independently.
- Custom executor submissions explicitly capture a minimal verified identity;
  worker scopes restore the prior security context even on failure. There is no
  inheritable/global user fallback.
- Chat verifies the account/session before work, before assistant persistence and
  on its one-second heartbeat. Logout, expiry, disablement or security-version
  changes cancel the stream using the existing cancelled event/cleanup behavior.
- Structured LLM calls and embedding calls share revocation checks. Optional jobs
  recheck before paid work and before committing results. Calls already dispatched
  may continue until their existing cancellation/deadline; cancelling locally
  cannot guarantee that the provider performed no billable work.
- Internal recovery/status cleanup operates on server-held job/receipt identities,
  has no public endpoint, and does not initiate provider calls.

## Login abuse, CORS and deployment

Login attempts (including successful attempts) are bounded to six per normalized
account/minute, thirty per direct client IP/minute, and two concurrent password
verifications. Account keys are hashed in a bounded expiring in-memory map. All
credential outcomes use the same limits and generic failures; there is no
permanent lockout. Limits reset on restart and are per instance. They are not a
distributed abuse/DoS solution. Run one backend replica initially.

`CORS_ALLOWED_ORIGINS` defaults to empty: cross-origin browser requests are denied.
If deliberately configured, use exact trusted origins; wildcard credentialed
origins are rejected. SameSite=Lax does not establish cross-site cookie support.
Prefer one browser-facing HTTPS origin and private frontend-to-Java requests.

`server.forward-headers-strategy=none` deliberately ignores untrusted forwarding
headers. Reverse proxies should strip client-supplied forwarding headers, enforce
HTTPS, keep Java/PostgreSQL private, apply suitable request/CSRF-bootstrap rate and
body limits, and preserve SSE flushing/timeouts. TLS proxying does not require
weakening the Secure cookie. The backend sees the React Router server's direct IP,
so its IP login limit is shared by proxied users; any future client-IP forwarding
requires a separately designed trusted-proxy boundary.

Local private HTTP development requires `APP_HOST=127.0.0.1` (or `::1`) and
`SESSION_COOKIE_SECURE=false`. Production should retain Secure cookies and HTTPS.
Do not bind an insecure-cookie development configuration to a public interface.

## Phase 2C frontend requirements

1. Add login/current-user/logout UI and protect loaders/actions/resource routes.
2. Preserve one backend session authority. Forward only the intended session
   cookie from each incoming browser request; do not use a shared server cookie
   jar, global headers or a second independent login session.
3. Relay every relevant Set-Cookie header on CSRF initialization, login rotation
   and logout. Node fetch does not inherit browser cookies automatically.
4. Carry the browser-supplied CSRF header/form token through every mutation.
5. Update the generic API client **and** direct generation, cancellation, export
   and portrait fetches. Keep login redirects at the UI layer; API/SSE callers
   receive structured failures.
6. Handle 401, csrf_invalid, forbidden and owner-404 distinctly before generic
   fallback/error conversion. A provider authentication error is not session expiry.
7. Clear account-specific client state, abort streams and revalidate on logout or
   account switching. Never show the previous account's cached transcript/portraits.
8. Preserve private/no-store caching on SSR data and authenticated assets. Do not
   strip the backend's private portrait-cache directive.
9. Do not automatically retry paid operations after reauthentication. Preserve
   client request IDs for deliberate same-user Retry/replay.

Frontend login pages, cookie/CSRF forwarding and browser authentication tests are
**deferred to Phase 2C**, not implemented or integration-tested here. Existing
frontend full-stack scripts must be adapted then; no temporary anonymous access
was added to keep them working.

Invitations, user management and password-reset workflows remain Phase 3. Usage
ledgers, quotas, budgets and distributed concurrency/cost controls remain Phase 4.
No public-deployment readiness is implied by backend test success.

## Verification

Only disposable PostgreSQL 17/pgvector Testcontainers and fake provider endpoints
are used. Tests do not bootstrap/migrate the operator's database or make paid calls.
Existing behavior tests now use explicit users, persisted sessions and CSRF tokens;
they do not disable security filters. Spring contexts close after each integration
class so session-maintenance tasks cannot outlive their disposable database.

```sh
cd backend
./mvnw --batch-mode --no-transfer-progress clean verify -Pintegration
git diff --check
```

Focused security/startup checks:

```sh
./mvnw --batch-mode --no-transfer-progress verify -Pintegration \
  -Dit.test=SecurityIT,RuntimeStartupIT,InstallationCliIT,OwnershipMigrationIT
```

The suite covers real login/session fixation, CSRF, revocation, role boundaries,
owner isolation, nested ID substitution, imports, search/export, streaming/replay/
Stop/Retry, background identity scope, provider denial, production Secure cookies,
and startup before/after explicit migration. Existing character/memory/state/lore/
portrait/summary/provider regressions remain included. Compilation, packaging and
Flyway validation are included; no backend formatter/static-analysis plugin is
configured. Frontend UI/proxy integration remains untested until Phase 2C.
