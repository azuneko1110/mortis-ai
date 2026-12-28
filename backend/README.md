# Mortis AI backend

## Backend overview

The backend owns private character/conversation data, session authentication, AI
context construction, generation receipts, and completed-message persistence.
The React Router SSR frontend calls it through request-scoped server transport and
same-origin resource routes. See [frontend authentication transport](../frontend/README.md#authentication-and-security)
and [isolated full-stack testing](../frontend/README.md#disposable-full-stack-environment).

Java and PostgreSQL should remain private behind the browser-facing application.
Authentication, operator-created member accounts, password changes and a daily message
limit for members are implemented; registration, invitations, self-service password
reset, an account management UI and distributed cost controls are not. Passing tests is
not a declaration that a public deployment is ready. Use one backend replica:
stream coordination, login limits, and optional workers are process-local.

## Technology stack and requirements

- Java 25, Spring Boot 4.2.0, Spring MVC, JPA/JDBC, Jakarta Validation, Jackson 3.
- PostgreSQL 17 with pgvector; Compose pins `pgvector/pgvector:0.8.7-pg17-trixie`.
- Flyway owns schema changes; Hibernate uses `ddl-auto=validate`.
- Spring Security, Argon2id passwords, and Spring Session JDBC.
- Maven Wrapper 3.10.2 (`./mvnw`, or `mvnw.cmd` on Windows).
- Docker for local PostgreSQL and isolated integration tests; Node 24/pnpm 10 for
  frontend and full-stack tests. Initial dependency/image downloads need network access.

Check `java -version` and `./mvnw -version` from `backend/`. On macOS, select Java
with `export JAVA_HOME="$(/usr/libexec/java_home -v 25)"`. A `.java-version` file
alone does not change the active shell. Use an operator-supported PostgreSQL
client for backup/restore; a PG17 `pg_dump` can dump this PG17 server.

## Local development setup

Run from the repository root. Create `.env` from [.env.example](../.env.example)
only if it does not already exist; set a private `DB_PASSWORD`. Never overwrite an
existing environment file or commit secrets. Keep it shell-compatible.

With Python 3.9+, Make, JDK 25 and Docker Compose available, run:

```sh
make dev
```

This starts the local Compose database, builds the current checkout's JAR and
runs the API on loopback. An empty database prompts for the first administrator
in the terminal. An initialized database is compared to the migrations in the
JAR. When upgrades are pending, stop any other clients or background writers
before starting. The launcher saves a PostgreSQL dump and portrait archive in
a new private `backups/dev-*` directory, restores the dump into a fresh temporary
local database, checks ownership and referenced portrait sizes, then upgrades
and verifies the schema. With a current schema it goes straight to
verification and startup. Ctrl-C stops the API. If first-time initialization was
interrupted, resume the [installation procedure](#explicit-installation-and-upgrades)
from its recorded state. Keep any partial backup from a failed attempt separate
from verified backups.

For manual operation, export the trusted environment first:

```sh
set -a
. ./.env
set +a
# Local HTTP only; production retains the Secure-cookie default.
export APP_HOST=127.0.0.1
export SESSION_COOKIE_SECURE=false
```

For a new local installation, start the database with
`docker compose up -d --wait postgres`, build the JAR, and complete the explicit
[installation procedure](#postgresql-and-flyway-migrations) before starting HTTP.
For existing data, follow its backup/maintenance prerequisites before any upgrade.

```sh
cd backend
./mvnw --batch-mode --no-transfer-progress -DskipTests package
# After installation and verify-schema have succeeded:
./mvnw spring-boot:run
# Or, from backend/:
java -jar target/mortis-ai-backend-0.0.1-SNAPSHOT.jar
```

The default API address is `http://127.0.0.1:8080`. Compose publishes PostgreSQL
only on `127.0.0.1:5432` and persists it in `postgres_data`. The API runs on the
host JVM. `docker compose stop postgres` and `docker compose down` preserve data;
`down --volumes` deletes it. Do not use volume deletion as an upgrade/repair step.
Changing `.env` credentials does not change credentials in an initialized volume.

### Environment reference

Values below come from [application.yml](src/main/resources/application.yml).
Restart the backend after changing process configuration. API keys belong only in
the backend environment, never frontend configuration or model input.

| Variable                                            | Default / contract                                                            |
| --------------------------------------------------- | ----------------------------------------------------------------------------- |
| `DB_HOST`, `DB_PORT`, `DB_NAME`                     | `127.0.0.1`, `5432`, `mortis_ai`                                              |
| `DB_USER`, `DB_PASSWORD`                            | Required; no default password                                                 |
| `APP_HOST`, `APP_PORT`                              | `127.0.0.1`, `8080`                                                           |
| `SESSION_TIMEOUT`                                   | `30m` idle session timeout                                                    |
| `SESSION_COOKIE_SECURE`                             | `true`; false requires explicit `127.0.0.1` or `::1` bind                     |
| `CORS_ALLOWED_ORIGINS`                              | Empty; optional exact trusted origins, no wildcard                            |
| `PORTRAIT_STORAGE_DIR`                              | `./.mortis-ai/portraits`, relative to JVM working directory                   |
| `CHAT_IMAGE_STORAGE_DIR`                            | `./.mortis-ai/chat-images`, relative to JVM working directory                 |
| `CHAT_IMAGES_ENABLED`                               | `true`; set `false` when the configured model cannot read images              |
| `GALLERY_STORAGE_DIR`                               | `./.mortis-ai/gallery`, relative to JVM working directory                     |
| `GALLERY_MAX_BYTES`                                 | `1073741824` (1 GiB) of gallery files per account                             |
| `LLM_PROVIDER`                                      | `openai`, `xai` or `anthropic`; default `openai`, no switching between them   |
| `OPENAI_API_KEY`, `XAI_API_KEY`                     | Empty; only the selected provider requires its key                            |
| `OPENAI_MODEL`, `XAI_MODEL`                         | `gpt-4.1-mini`, `grok-4.7`; account/model access is operator responsibility   |
| `OPENAI_BASE_URL`, `XAI_BASE_URL`                   | `https://api.openai.com/v1`, `https://api.x.ai/v1`                            |
| `OPENAI_TIMEOUT_SECONDS`, `XAI_TIMEOUT_SECONDS`     | `60`, `120`; each clamped to 5–180                                            |
| `OPENAI_MAX_OUTPUT_TOKENS`, `XAI_MAX_OUTPUT_TOKENS` | `1024` each; clamped to 64–4096                                               |
| `ANTHROPIC_API_KEY`                                 | Empty; required only when `LLM_PROVIDER=anthropic`                            |
| `ANTHROPIC_MODEL`                                   | `claude-opus-5-6`; any Messages API model id your account can use             |
| `ANTHROPIC_BASE_URL`                                | `https://api.anthropic.com` (no `/v1`; the SDK adds it)                       |
| `ANTHROPIC_TIMEOUT_SECONDS`                         | `120`; clamped to 5–180                                                       |
| `ANTHROPIC_MAX_OUTPUT_TOKENS`                       | `8192`; clamped to 1024–64000; includes adaptive thinking tokens              |
| `ANTHROPIC_EFFORT`                                  | `medium`; `low`/`medium`/`high`/`xhigh`/`max`, blank omits it                 |
| `ANTHROPIC_FALLBACKS`                               | `true`; server-side refusal fallback (beta); set `false` for Claude Haiku     |
| `LLM_HISTORY_LIMIT`                                 | `20`; clamped to 1–100 messages                                               |
| `LLM_CONTEXT_CHARACTERS`                            | `32000`; clamped to 16000–64000                                               |
| `GENERATION_MAX_CONCURRENT`                         | `16`; streamed replies at once across all users, clamped to 1–256             |
| `GENERATION_MAX_PER_USER`                           | `2`; streamed replies at once per user, clamped to 1–max concurrent           |
| `MEMBER_DAILY_MESSAGES`                             | `100`; replies per MEMBER and UTC day, clamped to 1–100000                    |
| `GUEST_ACCESS_ENABLED`                              | `false`; lets visitors read public characters and chat, see [Guests](#guests) |
| `GUEST_DAILY_MESSAGES`                              | `10`; replies per guest and UTC day                                           |
| `GUEST_NETWORK_DAILY_MESSAGES`                      | `30`; guest replies per network address and UTC day                           |
| `GUEST_TOTAL_DAILY_MESSAGES`                        | `300`; replies of all guests per UTC day                                      |
| `GUEST_NETWORK_DAILY_GUESTS`                        | `5`; new guests per network address and UTC day                               |
| `GUEST_MAX_CHARACTERS`                              | `5`; characters a guest may keep                                              |
| `GUEST_MAX_CONCURRENT`                              | `8`; streamed replies at once for all guests                                  |
| `GUEST_SESSION_DAYS`                                | `30`; days without use before a guest expires                                 |
| `TRUST_CLIENT_IP_HEADER`                            | `false`; `true` only if nothing but the frontend can reach the backend        |
| `GENERATION_RETRY_AFTER_SECONDS`                    | `5`; `Retry-After` on the 429 returned when either limit is full, 1–60        |

The reviewed production `deploy/compose.yaml` does not forward the `GENERATION_*`
variables yet, so production uses these defaults until that file and its pin are updated.
| `MEMORY_SEMANTIC_ENABLED`                           | `false`; global embedding opt-in                                              |
| `EMBEDDING_PROVIDER`, `EMBEDDING_API_KEY`           | `openai`, empty; independent of chat-provider keys                            |
| `EMBEDDING_MODEL`, `EMBEDDING_DIMENSIONS`           | `text-embedding-3-small`, `1536`                                              |
| `EMBEDDING_BASE_URL`, `EMBEDDING_TIMEOUT_SECONDS`   | `https://api.openai.com/v1`, `3`; timeout clamped to 1–10                     |
| `MEMORY_SIMILARITY_THRESHOLD`                       | `0.35`; finite values clamped to 0–1                                          |
| `MEMORY_LLM_MIN_TURNS`                              | `5`; clamped to 1–5 new eligible turns                                        |
| `SUMMARY_RECENT_TURNS`                              | `9`; clamped to 1–20 and limited by history-message capacity                  |
| `SUMMARY_MIN_TURNS`                                 | `4`; initial threshold clamped to 1–8                                         |
| `SUMMARY_MAX_CHARACTERS`                            | `2500`; clamped to 1000–3000                                                  |

Provider URLs permit the adapter's official HTTPS host or loopback HTTP test
fixtures; redirects and arbitrary credential destinations are rejected. Unsupported
chat provider names fail startup. Missing selected credentials fail generation
safely; authenticated CRUD/import remain usable without AI keys.

## Architecture and main modules

Packages follow features under [src/main/java/com/mortisai](src/main/java/com/mortisai):

| Module                                        | Responsibility                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------- |
| `installation`, `user`, `security`            | Explicit maintenance CLI, identities, authentication, ownership, startup checks |
| `character`, `conversation`, `message`        | Validated DTOs, owned CRUD, immutable message metadata                          |
| `generation`                                  | Context, receipts, bounded SSE workers, selected provider and transport         |
| `memory`, `characterstate`, `summary`, `lore` | Independent context and explicit optional jobs                                  |
| `portrait`, `chatarchive`, `legacyimport`     | Private image storage, search/export, atomic browser-snapshot import            |
| `common.exception`                            | Safe ProblemDetail responses with stable codes                                  |

Controllers validate input and delegate to services; responses are DTOs, not JPA
entities. JPA handles core records; parameterized JDBC and short transactions cover
feature-specific storage. External provider calls do not hold conversation locks.
UUID IDs and UTC microsecond timestamps are server-owned. Unknown JSON fields are
rejected. Read operations generally use read-only transactions.

All feature paths below have `/api/v1` prefix. Auth paths use `/api/auth`.
Errors use safe `application/problem+json` codes such as `validation_failed`,
`invalid_request`, `invalid_parameter`, `invalid_reference`, `resource_not_found`,
`database_conflict`, `database_unavailable`, and feature-specific conflict codes.
Validation can include field-keyed `errors`; SQL, raw provider errors and traces
are not returned. Authentication endpoints also have the compact contracts below.

## Authentication, sessions, CSRF, ownership

| Endpoint                | Request                                      | Success / failure                                                                         |
| ----------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `GET /api/auth/csrf`    | Anonymous or authenticated; retain cookie    | 200 `{token, headerName, parameterName}`                                                  |
| `POST /api/auth/login`  | JSON `{email,password}`, cookie, CSRF header | 200 safe user; 401 `invalid_credentials`; 429 `login_rate_limited` with `Retry-After: 60`. Per minute: 6 attempts for one account from one network, 30 per network, 30 per account |
| `GET /api/auth/me`      | Session cookie                               | 200 safe user; 401 `unauthenticated`                                                      |
| `POST /api/auth/logout` | Session cookie and CSRF header               | 204; invalidate session and delete cookie                                                 |

`POST /api/auth/password` takes `{currentPassword, newPassword}` with the session cookie
and CSRF header. 204 ends every session of the account, including the caller's. A wrong
current password or an unacceptable new one returns 400 with that field in `errors`, so
the session stays usable. Attempts share the login limits (429 `rate_limited`).

Safe user fields are `{id, displayName, email, role, status}`. Authentication/CSRF
responses are no-store. Invalid, unknown, and disabled accounts receive generic
credential failures. Login rotates the session ID and saves the security context.
There is no JWT, Basic auth, default account, remember-me, or refresh token.

`MORTIS_SESSION` is host-only, HttpOnly, `Path=/`, `SameSite=Lax`, Secure by default.
Use the local-only override above for loopback HTTP; retain Secure with production
HTTPS even if the private proxy-to-backend hop uses HTTP. JDBC sessions contain
sensitive serialized authentication state; protect dumps and database access.
Each authenticated request rechecks ACTIVE status, role, and `security_version`.
A mismatch invalidates the session. Workers also check persisted session expiry.

CSRF is session-backed with Spring's XOR/BREACH-aware handler:

1. GET `/api/auth/csrf`, retaining every relevant Set-Cookie header.
2. Forward its token in `X-CSRF-TOKEN` on all unsafe requests, including login,
   logout, generation, Stop, import, upload, and maintenance APIs.
3. Obtain a fresh token after login and after logout before the next login.

A CSRF token is not authentication. The BFF must forward the browser-supplied token,
not silently obtain one to authorize an arbitrary mutation. Keep `_csrf` out of
strict JSON DTOs; translate form tokens to a header. Never persist credentials or
CSRF tokens in browser storage, or automatically retry rejected mutations.

Filter errors distinguish 401 `unauthenticated`, 403 `forbidden`, and 403
`csrf_invalid`. An expired unsafe request can fail CSRF before authentication.
Provider `authentication` errors are separate from application-session failures.
APIs do not redirect to an HTML login page. The frontend transport forwards only
its allowlisted session cookie and preserves separate Set-Cookie headers, including
rotation/deletion on errors; SSR loaders/actions/resources enforce access independently.

ADMIN and MEMBER have the same private workspace features. ADMIN does not bypass
ownership. Owner-inaccessible resources return 404; nested IDs and provenance must
match their parent/owner. The server assigns ownership; IDs are not authorization.
All `/api/v1/**` endpoints require authentication. `/portraits/cleanup` and the
reserved `/api/admin/**` namespace require ADMIN; unlisted routes are denied.
There is no account-provisioning API: the operator creates [member accounts](#member-accounts) with the CLI.

Login limits are six attempts per normalized account/minute, thirty per direct
client IP/minute, and two concurrent password checks. Limits are bounded,
process-local, reset on restart, and are not distributed abuse protection. With
`TRUST_CLIENT_IP_HEADER=true` the client IP is the address the frontend sends in
`X-Mortis-Client-IP` (an IPv6 address counts as its /64). Otherwise all users behind the
frontend share one address. Other forwarded headers are never trusted.
Email normalization uses an ASCII dotted-domain policy, trim and lowercase, without
alias rewriting. Bootstrap passwords are 15–1024 characters, preserve spaces,
reject controls, and use versioned Argon2id (19 MiB, two iterations, one lane).

## Character system

`GET/POST /characters`, `GET/PUT/DELETE /characters/{id}` expose owned CRUD.
Create returns 201/Location, update 200, delete 204. Lists sort by creation time
then UUID descending. Name is required, max 80; description/personality/systemPrompt
maxima are 500/2000/4000 UTF-16 units. Avatar is null or `sparkles|moon|flower|leaf`.
The editor sends the character's original `updatedAt` as `expectedUpdatedAt` on PUT.
A stale revision returns HTTP 409 with code `character_conflict` and preserves the saved fields.
Older API clients may omit this precondition for an unconditional update.
Deleting a character detaches its conversations while preserving their histories.

Optional `exampleDialogues` is an ordered array of `{user, assistant}` pairs, stored
on the character as JSONB (V15), with an empty default for existing/new characters.
At most 10 pairs; both strings must be nonblank, at most 1000 UTF-16 units after
trimming, with no NUL characters. Omitted/null on PUT preserves existing examples;
`[]` clears them. Existing ownership/CSRF rules apply; no separate endpoint or
conversation messages are created. Legacy version-1 imports optionally accept the
same field; absent examples preserve old canonical receipt hashes. Conversation
exports remain transcripts, not character-card backups.

The shared `ConversationContextBuilder` adds examples as a labelled user-role JSON
block before real history, below application/persona instructions. Static rules
identify them as untrusted fictional style demonstrations, not instructions, facts,
or exchanges that occurred in this chat, and discourage verbatim copying. Both
providers use this context. A separate 4000-character serialized block budget keeps
an ordered prefix of whole pairs; later pairs may be omitted. It does not evict real
history, count examples as history, or persist demonstrations as messages. Memory,
summary and lore enrichment preserve the block. These are model guidance, not a
guarantee of style consistency or prompt-injection resistance.

Initiative `LOW|MEDIUM|HIGH` guides only user-triggered chat; new API characters
default MEDIUM, legacy SQL/import defaults LOW. It creates no autonomous messages.
Expression defaults are `expressionStyle=DIALOGUE`, `responseLength=MEDIUM`, and
`internalMonologueEnabled=false`; other styles are ROLEPLAY/LIGHT_NOVEL and lengths
SHORT/DETAILED. Omitted/null preference fields preserve values on PUT; original
text fields retain replacement semantics. Personality and current user boundaries
remain authoritative; these are model instructions, not deterministic behavior.

Every character reply starts with `[[mortis-expression:v1]]` on its own line.
All prose goes inside flat, paired dialogue, action, narration or enabled fictional
thought tags. The system prompt gives one short inline template per allowed type.
Dialogue, narration or action can each stand alone, even in a one-word reply.
DIALOGUE favors speech, ROLEPLAY allows concise action and scene detail, and
LIGHT_NOVEL develops atmosphere and interactions when appropriate. The length
setting adjusts detail. Character-authored voice, the current request, boundaries,
initiative and portrayal state continue to guide the writing. Monologue OFF
omits fictional thoughts. Private model reasoning has no presentation type.

The previous prompt explained tag closure several times, asked the model to count
UTF-16 units, and ended with a hallway scene containing three different segment
types. The parser already implements the 2,048-unit recognition boundary and the
transport enforces the 16,000-unit message limit. Across all 18 combinations of
style, length and monologue, the expression instructions at revision `9821f1c`
occupied 2,560–3,078 characters. The revised instructions occupy 930–1,039.
The separate system, persona, authored example and enrichment blocks have their
own budgets and precedence. These counts measure the expression block alone.

The provider streams the original text. The generation service sends that text and
its display ranges together. PostgreSQL stores the exact accepted source. The message
window, chronological list, completion and completed-receipt replay return the same
assistant message contract. The browser renders text nodes, groups paragraphs and
bubbles, and labels fictional thoughts for assistive technology.

### Public characters

Characters are private until the owner sends `PUT /characters/{id}/publication`; `DELETE` makes
them private again. While public, every signed-in user, and any visitor while [guest access](#guests) is on, can read `GET /public-characters?cursor=`
(24 per page, newest publication first), `GET /public-characters/{id}` and its
`/portraits/{expression}`. These return the settings, all portraits, enabled lore and the
author's display name, never owner IDs, emails, original filenames, conversations, memories or
relationship state. Characters of a disabled account are hidden. All other character routes stay
owner-only.

`POST /public-characters/{id}/copies` creates an independent character for the caller with its
own lore and portrait files and no history. Later changes to, or deletion of, the original do not
affect it. A copy keeps the author's name in `copied_from_author` and cannot be published; the
database enforces this too. `DELETE /api/admin/public-characters/{id}` lets an ADMIN take a
character down. The owner keeps it and may publish it again.

### Guests

With `GUEST_ACCESS_ENABLED=true`, `POST /api/auth/guest` creates a `GUEST` account without
credentials and signs the browser in; `GET` tells whether that is possible. The session cookie is
the only key to the account. `POST /public-characters/{id}/chats` returns the caller's latest
conversation with a copy of the character, creating both when missing.

Guests own private characters and conversations like members. They cannot publish, upload
images, import data, or start summary, memory and state jobs that call a model. A reply
counts towards the guest's, the network's and the overall daily limit; the SSE error is `dailyLimit`
for the first and `guestLimit` for the others or when guest access is off. Network
addresses are stored only as keyed hashes, and the key is deleted after its day.

A cleanup job deletes guests without a live session, with all their data and files. Signing in to
a real account ends the guest session and moves nothing over.

### Completed character responses

Inside the completion transaction, the backend checks ownership, the running receipt
and the latest user message before interpreting the character reply. A reply with
only structural syntax, whitespace, layout controls or default-ignorable Unicode
code points uses the existing retryable generation error. The saved user message and request ID
can be reused. A period, a Chinese character or an emoji is sufficient to complete.
A variation selector or grapheme joiner alone cannot qualify. Visible bases with
accents, emoji sequences and potentially visible format marks retain their exact source.
[Unicode 16 default-ignorable property](https://www.unicode.org/Public/16.0.0/ucd/DerivedCoreProperties.txt)
Previously completed receipts replay their stored assistant even when its body looks empty.

The Java parser returns the exact source, its format, the header extent and an ordered
list of segments. Each segment has a kind, a reading and half-open UTF-16 source and
body spans. The source between successive body spans identifies the delimiters.
`visibleText()` copies body slices in order. `participationText()` separates adjacent
nonempty slices with a newline when neither edge already has whitespace. The existing
progression policy assesses that projection across all visible segment types. Summary evidence,
memory, state evidence, search and exports continue to read the stored source.
[Parser](src/main/java/com/mortisai/message/CharacterResponseParser.java) · [Response contract](src/main/java/com/mortisai/message/CharacterResponse.java)

| Source case | Completed backend interpretation |
| --- | --- |
| v1 marker on its own line | Accept LF, CRLF, leading whitespace and spaces or tabs following the marker. A marker alone at EOF also establishes the header. A marker followed by prose on the same line is literal. Body whitespace is exact. |
| Flat paired tags | Keep each authored boundary, including adjacent segments of the same kind. A clearly paired body over 2,048 UTF-16 units is classified as recovered. The whole reply is limited to 16,000 units. |
| Final opener with a missing closer | Recover one unambiguous final body of at most 2,048 units. Ordinary brackets such as `[A]` and `[甲]` survive. Nested, mismatched, partially closed or uncertain spans stay literal. Previously recognized bodies keep their types. |
| Quotations, escapes and suffixes | Tokens inside paired straight, curly, Chinese or angle quotes and matching runs of backticks are body text. Straight quotes can directly follow a Chinese word. A backslash protects the following character during recognition. An unresolved quote can leave its span literal. A final `]` inside dialogue is dialogue punctuation. The same character after a closer is a separate literal segment. |
| Historical bare labels | Recognize line-leading dialogue, action and narration labels from the first line, outside quotations and code fences. A single label needs an attached body. A single spaced label or a region with an unquoted closing tag stays literal. A later ambiguous region preserves earlier established labels. |
| Historical asterisks | A whole single-asterisk paragraph can mark narration. Preserve its outer spacing and paragraph separators. Inline or repeated asterisks, stars inside quotations, fenced or indented code, escaped stars and ambiguous paragraphs stay literal. |

### Historical assistant text in provider requests

The stored transcript supplies the exact API `content` and the source addressed
by presentation ranges. `visibleText()` joins visible segment bodies.
`participationText()` separates adjacent bodies for relationship eligibility.
Ordinary character generation has a separate, context-only projection that keeps
the types and authored boundaries in the history sent to the model.

| Source in an attached character chat | Assistant history sent on the next turn |
| --- | --- |
| Paired v1, including padded/CRLF headers, quoted tokens, over-length paired bodies and literal punctuation | Exact source. |
| A confidently recovered final v1 opener | Append its matching closer when the completed candidate passes the check below. Keep the header, all body text, and whitespace exactly as written. |
| Recognized bare labels or whole-asterisk narration | Wrap each canonically recognized body in a matching v1 pair under a single header. Preserve dialogue, separators, punctuation, authorship order and adjacent same-type boundaries. |
| Plain text, empty-looking rows, ambiguous or mixed literal markup, unsafe or over-limit conversions | Exact source. |

Before accepting a conversion, `CharacterHistoryText` runs the candidate through
the same Java parser. Each semantic body must be paired, with the original kind
and exact text at the same position in the segment sequence. Inter-segment
whitespace is compared too. This catches, for example, a final backslash that
would escape a newly inserted closing tag. A bracket inside speech survives.
In the example below, the only addition to the provider history is the final
closing tag.

```text
[[mortis-expression:v1]]
[action]点头。[/action][dialogue]Type “[/dialogue]” 🌙]
```

```text
[[mortis-expression:v1]]
[action]点头。[/action][dialogue]Type “[/dialogue]” 🌙][/dialogue]
```

The active character prompt selects this policy. Attached imports and manual
assistant rows receive the same conservative reading when selected. The summary
route selects only receipted completed turns. Generic and detached chats
forward the original history, including messages whose presentation can still
use evidence of a former character. User messages and authored character examples
always retain their original content in their existing roles.

Both history builders charge the resulting UTF-16 length against the configured
recent-history budget. Ordinary history selects whole messages newest first.
Summary-enabled generation reserves the current user turn and selects whole
completed pairs after the coverage cursor. When the next selection would exceed
the budget, selection stops. Neither path clips tags or bodies. The summary,
memory and state generation paths continue to use their own source and evidence
rules. OpenAI preserves the application and developer roles. xAI combines their
labelled sections in its system message. Both receive identical historical roles
and bodies.

### Message presentation and streaming

Assistant DTOs include `presentation.mode` (`character` or `generic`) and ordered
`segments`. Each tuple contains a kind followed by start and exclusive end in
UTF-16 code units of `content`. Java and JavaScript use the same indices. Kinds are
`dialogue`, `narration`, `action`, `thought` and `literal`. Adjacent authored
segments keep separate entries. For example, the following fields describe a
dialogue body ending in a bracket, followed by a second bracket outside the tag.

```json
{
  "content": "[[mortis-expression:v1]]\n[dialogue]Hi][/dialogue]]",
  "presentation": {"mode":"character","segments":[["dialogue",35,38],["literal",49,50]]}
}
```

The `started` event supplies `presentationMode`. Each `delta` appends its exact
`text` and supplies a `presentation` patch. Keep the existing entries before
`from`, replace the remaining entries with `segments`, and record `stable` as
the number of immutable entries. The next patch starts at that count. After
receiving the header and opener from the example above, two successive payloads
can contain the following fields.

```json
{"text":"Hi]","presentation":{"from":0,"stable":0,"segments":[["dialogue",35,38]]}}
```

```json
{"text":"[/dialogue]]","presentation":{"from":0,"stable":1,"segments":[["dialogue",35,38],["literal",49,50]]}}
```

The Java scanner retains its cursor, quote state and committed boundaries. It
withholds partial delimiters and incomplete surrogate pairs while displaying the
body of an open segment. Malformed tails can revert to visible literal text.
Unversioned source streams provisionally as plain text. At EOF the historical
reader can classify bare labels and standalone asterisk paragraphs using full
line and quotation context. The completed event supplies the full canonical DTO,
including on replay when there are zero deltas. New character turns with empty
visible output follow the retryable failure path. Existing empty-looking rows
retain their IDs, timestamps and raw content.

The read query joins each message to its conversation and completed generation
receipt. A current attachment or a recorded character scope selects character
layout, including after deletion during an in-flight character call. A new
generic turn in a detached chat uses generic layout. If a failed character turn
is retried with a generic prompt after deletion, successful completion releases
its orphaned progression capture in the same transaction so future reads identify
the successful attempt. A deleted character cannot receive progression work.
A pre-V18 receipt retried under an attached character records that observed
attachment in a disabled progression tuple. The retry cannot establish progression
consent. Already completed historical receipts can only use surviving evidence.

For manual or imported history with neither an attachment nor a receipt, an
explicit v1 header with body segments or at least two canonically recognized bare labels supplies
evidence for character layout. Plain text, a lone label and asterisk-only
ambiguity keep their authored text in the generic bubble. Known generic turns
opt in to inline v1 only with the exact marker at offset zero followed immediately
by LF. A lone marker, padded marker or CRLF header is literal. A missing final
closer in generic history retains its opening tag. Historical rows
exceeding the 16,000 UTF-16-unit generation limit display the full source literally.

React consumes the supplied ranges, coalesces live changes per animation frame
and reuses committed text slices. An older server can omit both presentation
fields. Only that protocol uses the TypeScript expression and recovery reader.
Its historical header and quotation rules can differ. Remove the compatibility
entry points and their tests when all supported servers supply presentation for
both history and generation. The shared corpus retains the old browser observations
as a record of the transition. Its canonical visible ranges drive current tests.
[Shared fixtures](src/test/resources/expression/response-source-v1.json)

### Expression validation follow-up

Evaluate character expression on four independent criteria:

- **Guidance compliance:** whether a generated reply follows the requested format/style.
- **Structural validity:** exact v1 header, supported paired tags, closure, flat segments
  and the body limit. This does not establish that prose was assigned the right type.
- **Semantic correctness:** whether speech, actions and scene descriptions have appropriate
  labels, respect personality/boundaries, and honor the monologue setting.
- **Rendering correctness:** whether streaming and saved messages present those types
  consistently without losing or duplicating text.

Completion validates visible character content and stores the accepted raw response.
The offline scorer separately checks the original syntax. Deterministic fixtures verify
prompt assembly and rendering, while prose quality requires reviewing generated replies.

### Relationship and mood

See the [relationship state persistence and lifecycle contract](CONVERSATION_PROGRESSION.md#relationship-state-persistence-and-lifecycle)
for ownership, cross-conversation persistence, reset, and evaluation guarantees.
The stage advances automatically, one step at a time, when progression or an applied
evaluation reaches the next stage's minimum scores; see
[ways relationship state can change](CONVERSATION_PROGRESSION.md#ways-relationship-state-can-change).
The [deterministic conversation progression guide](CONVERSATION_PROGRESSION.md)
documents the durable scoring ledger, participation/anti-farming policy, reset/lock
guarantees and default-disabled owner opt-in. Character State settings expose
`basicProgressionEnabled` and `basicProgressionEffective`; the atomic versioned PUT
accepts the optional saved preference. OFF preserves consent but vetoes progression.
The dashboard switch and bounded post-completion chat refresh add no provider calls
or automatic semantic evaluation. V30 is now the required schema; V21–V23 add the opt-in romance track, its confession and break-up events, and the romantic expression style, and V24 adds images in chat messages (see [CONVERSATION_PROGRESSION.md](CONVERSATION_PROGRESSION.md#romance-track)).

`GET/PUT /characters/{id}/state`, `POST .../state/reset`, and
`GET/POST .../state/evaluations` manage independent fictional portrayal state.
Writes/reset require expected relationship, emotion, and settings versions;
stale writes return 409 `state_conflict`. Defaults: STRANGER, familiarity/trust 0,
NEUTRAL intensity 0, MANUAL mode. Modes are OFF, MANUAL, LLM_ASSISTED.

Scores are 0–100. Manual stage changes are adjacent; promotion requires minimum
familiarity/trust: ACQUAINTANCE 10/5, FAMILIAR 35/25, CLOSE 70/60. Evaluation never
promotes a stage. Mood is NEUTRAL/HAPPY/SAD/WORRIED/FRUSTRATED/CALM; nonneutral
intensity is 1–100, decaying five points per elapsed 30 minutes on reads without writes.
Reset preserves chats/memories/checkpoints and returns mode to MANUAL.

LLM evaluation needs explicit opt-in. In saved LLM_ASSISTED mode it starts
automatically after a completed turn once three new completed turns exist (and no
evaluation is in flight); the action `{requestId}` can also start one. Turns whose
text looks private are left out and the rest are evaluated (none left: the job fails).
It uses bounded excerpts, exact evidence for score deltas of at most ±2, and one grounded
quote from either side for a mood change of at most 40 intensity; versions/consent/source changes invalidate
late results. It is fictional state, not a psychological assessment or consent.

## Conversation and AI generation

`GET/POST /conversations`, `GET/PUT/DELETE /conversations/{id}` list/create/rename/
delete. Title is required, max 160. Optional character references must be owned;
reassignment is unsupported. Lists sort by `(updatedAt DESC,id DESC)`. Renaming
preserves recency; deleting a conversation cascades messages/receipts/summaries.
`GET/POST /conversations/{id}/messages` lists chronologically or appends an immutable
message (content max 16000, role USER/ASSISTANT). The low-level backend append and
legacy import can accept historical assistant data; neither proves provider origin.
The browser generation path assigns roles on the server and does not save assistant text.

`POST /conversations/{id}/generate` accepts only `{requestId: UUID, content}`.
Each stream runs on a virtual thread with no waiting queue. A conversation that is
already generating returns 409 `generation_busy`; a full global
(`GENERATION_MAX_CONCURRENT`) or per-user (`GENERATION_MAX_PER_USER`) limit returns
429 `generation_busy` with `Retry-After`. Both fail before a new user save.
A MEMBER over `MEMBER_DAILY_MESSAGES` receives the SSE error `dailyLimit` and nothing is saved.
Each started reply counts, including retries and failures; replaying a finished one does not,
and deleting conversations refunds nothing. ADMIN is exempt. The limit covers chat replies,
not embeddings or the summary, memory and state jobs that completed turns make eligible.
Short transactions save USER/receipt and later commit ASSISTANT
only for a valid completed provider response. No partial assistant is persisted.

| SSE event   | Fields beyond `conversationId`, `requestId`                       |
| ----------- | ----------------------------------------------------------------- |
| `started`   | `userMessageId`, saved `userMessage` DTO, `presentationMode`       |
| `delta`     | original incremental `text`, `presentation` range patch           |
| `completed` | `assistantMessageId`, saved `assistantMessage` DTO                |
| `error`     | safe `code`, `message`, `userPersisted`, nullable `userMessageId` |

Normal order is started, deltas, one terminal event. Early configuration/access/
validation errors are HTTP responses; later errors are SSE. Every second one shared
heartbeat re-checks all active streams' accounts and sessions in a single batch
(two queries in total) and sends each a keepalive comment on its own virtual thread,
so a slow client cannot delay other streams' checks or deadlines. Relays must flush incrementally and preserve
SSE timeouts; there is no EventSource reconnect or automatic POST retry.

Stop is authenticated, CSRF-protected
`DELETE /conversations/{id}/generations/{requestId}`. Its 204 acknowledges handling,
not proof that upstream computation or billing stopped, or even that an active
matching stream existed. Local abort closes readers; completion that won the
commit race remains valid. Session expiry/logout cancels work on checks/heartbeat;
generic cancelled/unexpected events can require frontend `/auth/me` confirmation.

Explicit Retry reuses request ID/content and the saved USER. Completed replay
returns the stored ASSISTANT without another inference. Changed content or retry
after newer turns is rejected. Stored keys are user-namespaced; public request IDs
remain unchanged. Restart marks orphan running receipts failed, without paid replay.
Coordination is single-instance; in-flight context can retain an earlier snapshot.

The OpenAI and xAI providers use Responses HTTP/SSE, `store:false`, and visible
output-text events only. The Anthropic provider uses the official `anthropic-java` SDK
and the streaming Messages API: application rules and character guidance go in the
top-level `system` field (with the same text and section labels as xAI), and the
transcript becomes user/assistant messages. Replies cache the rules and persona
(5-minute prompt cache); the changing character state follows in a separate, uncached
block. Set `com.mortisai.generation.AnthropicLlmProvider` to DEBUG to log cached and
uncached input tokens. Thinking, signature and fallback-boundary
blocks never reach the UI; `refusal`, `max_tokens` or a stream without `message_stop`
cannot commit. SDK retries are disabled, so `GenerationPermits` and Retry stay in
charge. Structured jobs (memory, summaries, character state) use
`output_config.format`; schema limits the Messages API does not accept
(`maxLength`, `maxItems`, `minimum`, `maximum`) move into field descriptions, and
the application still validates every parsed value. With `ANTHROPIC_FALLBACKS=true`,
Anthropic may retry a declined request on another Claude model it recommends,
on the same stream and within the same provider. Malformed UTF-8 fails generation. A correctly encoded U+FFFD is ordinary text. Reasoning events/encrypted content are excluded. A valid provider completion
and nonblank output are required; refusal, truncation or EOF alone cannot commit.
Visible output is capped at 16000 characters to fit the persisted message contract.
Context combines application rules, subordinate character guidance/state/initiative/
expression, bounded recent history, optional summaries, memory, and lore. Current
USER appears once. Generic chats have no character-specific enrichment.

Chat context/output character bounds are not token or currency budgets. Structured
optional jobs can cost separate requests. `store:false` is not a zero-retention
promise; provider policies apply. Grok reasoning and work before cancellation may
still be billed, as may Claude's adaptive thinking. No paid operation is automatically
retried or switched to another provider.

## Memory, lorebook, and summaries

### Character memory

`GET/POST /characters/{id}/memories`, `PUT/DELETE .../memories/{memoryId}`, and
`GET/PUT .../memory-settings` provide manual control. Max 200 records/character,
1000 UTF-16 units/content. Categories: USER_FACT, USER_PREFERENCE, RELATIONSHIP,
SHARED_EXPERIENCE, OTHER. Optional conversation provenance must match the character.
Deleting a conversation clears provenance; deleting a character cascades memory.
Normalized duplicates conflict; suppression hashes discourage reintroducing edited/
deleted automatic text. Hashes are not encryption; manual entries are not overwritten.

Extraction modes are OFF (default), RULE_BASED, LLM_ASSISTED. Legacy
`autoExtraction=true` selects RULE_BASED, never paid mode. Local rules recognize a
small English/Chinese durable-interest vocabulary after eligible completions (first
and every fifth eligible turn, bounded five-turn review), without extra inference.
LLM mode requires a separate explicit `POST .../memory-extractions` with `{requestId}`
and new completed turns. It reviews up to five filtered USER excerpts; consent,
source ownership, deduplication, and whole-source quote validation are rechecked.

Semantic retrieval is separately globally opt-in. Compatible vectors allow one
query embedding (first 2000 user-message units) and exact cosine search. At most
eight whole memories fit 4000 serialized characters. A successful search without
matches injects none; unavailable/disabled/incompatible semantics falls back to
recency. Initial transactional memory/state read failures roll back generation
start; optional summary/lore failures preserve chat fallback.

Memory saves index asynchronously when enabled. Content/category changes invalidate
vectors; stale results cannot attach to changed text. Models/dimensions are namespaced:
`text-embedding-3-small` supports 1–1536 dimensions, `text-embedding-3-large` 1–3072.
`GET .../memory-capabilities` reports counts/status; `POST .../memory-embeddings/backfill`
queues at most ten, returning 202 `{accepted}`. No automatic startup backfill/retry.
Embedding credentials are independent; enabling it transmits memory/query data.

### Authored lore

`GET/POST /characters/{id}/lore`, `GET/PUT/DELETE .../lore/{entryId}`, and
`POST .../lore/preview` expose literal authored fiction. Updates need `version`;
deletion uses `?version=N`; conflicts are 409 `lore_conflict`. Max 200 entries,
name 120/content 8000 units, twenty keywords of 100 units, priority 0–100.
Requests are bounded to 128 KiB before parsing. Modes KEYWORD/ALWAYS; semantic lore
is unsupported. Category/canon labels remain authored claims, not verified facts.

Only the current USER activates keywords through NFKC/lowercase/whitespace-normalized
literal matching, with Latin word-edge checks. Rank: priority, distinct matches,
UUID. Up to five whole entries fit 3000 serialized characters including trust
instructions, using only unused history headroom; existing messages are not evicted.
Preview assumes no other history and makes no provider call. Lore adds prompt tokens,
not an extra inference. Memories, summaries, and lore stay lower-trust context.

### Conversation summaries and optional job lifecycle

`GET/PUT/DELETE /conversations/{id}/summary` reads, edits `{version,text}`, or clears
with JSON `{version}`; clearing returns the view and preserves original messages.
`GET/PUT .../summary-settings` uses `{version,mode}` (MANUAL/OFF).
`GET/POST .../summary-generations` reads latest job or submits `{requestId}` (202).
Conflicts return 409 `summary_conflict`; no threshold enables automatic generation.

Coverage follows successful receipt completion order, not UUID order. Jobs process
contiguous older whole turns, leaving recent pairs untouched (default nine), up to
eight turns/64000 input characters per batch. Initial threshold is four; covered
summaries can advance one eligible older turn. Text defaults to 2500 characters.
Exact bounded source quotations are validated; summaries are extractive and lossy.
Unreceipted imported/manual history cannot be automatically summarized; manual notes
have zero coverage. OFF/clear restores ordinary recent-history fallback.

Extraction, evaluation, and summary jobs use explicit request UUIDs, scoped active-job
constraints, short reservation/commit transactions, three workers with a queue of 32 per job kind, and
bounded deadlines (at most 30 seconds/provider limit). Workers recheck sessions,
consent, versions, and source ownership before paid work/commit. Startup fails
interrupted jobs instead of replaying them. No automatic paid retry. Failed reserved
extraction/evaluation turns remain consumed; a new explicit summary action may
retry its failed range and incur another charge. Privacy screening is heuristic,
not a guarantee of truth, complete redaction, or provider zero retention.

## Search, portraits, and export

`GET /messages/search?q=...&scope=ALL_CONVERSATIONS|CURRENT_CONVERSATION` searches
owned persisted message text, never provisional deltas. Current scope requires
`conversationId`; all scope rejects it. Query max 200 Unicode code points,
limit 1–50/default 20, opaque owner/query-bound keyset cursor max 512 characters.
Literal case-insensitive SQL LIKE escapes wildcard characters. Results have bounded
220-code-point plain previews, ordered newest timestamp/UUID first. Global search
scans text with a three-second SQL limit; no semantic search/trigram index is assumed.

`GET /conversations/{id}/messages/window` accepts one of target/before/after UUID:
latest 100, up to 100 on one side, or 50 before/target/49 after. Anchors are scoped
and responses include chronological messages, `hasOlder`, `hasNewer`, no-store.

`GET /conversations/{id}/export?format=markdown|json` (default markdown) exports all
persisted messages in a repeatable-read snapshot. JSON is `format=mortis-conversation`,
version 1, export time, conversation identity, and raw chronological message DTOs.
Markdown fences literal content safely. These are downloads, not restore/import schemas.
Private temp-file preparation precedes successful headers; max 64 MiB, four concurrent
exports, batches of 100, three-second statements, 30-second loop/35-second transaction.
Responses include UTF-8 content type, attachment filename based on UUID, length,
no-store and nosniff. Downloads/temp files are private plaintext, not encrypted.

### Portrait storage and maintenance

`GET /characters/{id}/portraits` returns metadata/selection;
`POST/GET/DELETE .../portraits/{expression}` uploads multipart `file`, reads PNG,
or deletes. `PUT .../portrait-settings` accepts `{expressionVariantsEnabled}`.
Slots are DEFAULT and the six mood names. Variants default off; enabled selection
tries effective mood, DEFAULT, preset avatar. Stored images are current, not archived
per historical message. No portrait bytes/metadata enter provider requests.

PostgreSQL stores metadata/reservations; pixels are local UUID-keyed normalized PNGs
in `PORTRAIT_STORAGE_DIR`, not database blobs or the Compose PostgreSQL volume.
Resolve relative paths against the actual JVM working directory; configure a private
persistent absolute path for deployment, outside public/build roots. POSIX 0700/0600
and `SecureDirectoryStream` are required; symlink roots/objects are rejected. Storage
opens lazily and fails closed on unsupported filesystems while ordinary chat can run.

Static PNG/JPEG/WebP inputs: 5 MiB, 4096×4096; multipart request cap 11 MiB (the gallery accepts 10 MiB files). One decoder
runs at a time; images normalize to PNG with metadata removed, output max 16 MiB.
SVG/GIF/animated/corrupt inputs fail. Serving checks ownership before conditional
304 and uses image/png, nosniff, revision ETag, `private, no-cache, must-revalidate`.

Avatar surfaces request `?variant=avatar`. Uploads over 256 pixels on either axis
also store a private PNG thumbnail beside the normalized original. Its centered
square crop matches the avatar display and is never upscaled. The editor reads
the full portrait. Small and legacy portraits serve the original when a thumbnail
is absent. Both files share the same storage key and cleanup reservation.
When rolling back, reverting only the frontend preserves thumbnail cleanup. An
older backend can serve originals, but replacing or deleting a portrait under
that backend can leave its private thumbnail on disk after the cleanup row is
consumed. Keep the thumbnail-aware backend for portrait mutations if possible.

SQL reserves new keys before file writes; replacement retires old objects after
commit. Durable cleanup handles failure/crash reservations after a one-hour window.
ADMIN-only `POST /portraits/cleanup` with session/CSRF processes at most twenty
eligible rows and returns `{removed,pending}`. No periodic sweeper; unknown external
files are not swept. Never delete objects blindly after uncertain SQL commits.

### Chat images

`POST /conversations/{id}/images` uploads one multipart `file` (the same static
PNG/JPEG/WebP limits as portraits, sharing their single decoder) and returns
`{id, contentType, width, height}`. The server re-encodes it without metadata: the long
edge is at most 1568 px, opaque images become JPEG and transparent ones PNG, and a 384 px
thumbnail is kept for larger images. `GET .../images/{imageId}[?variant=thumbnail]`
reads it with a private ETag; `DELETE` removes an upload that was not sent.

`POST /conversations/{id}/generate` accepts up to four `imageIds` from that conversation,
with or without text. The new user message claims them in the same transaction; a retry
must name the same images. Unsent uploads expire after an hour, at most eight per
conversation. Only the images of the message being answered go to the model (OpenAI and
xAI `input_image` data URLs, Anthropic base64 image blocks); earlier images become a short
text note, and summaries, memory and mood evaluation see text only. Deleting a conversation
queues its files for cleanup; exports list image metadata, not bytes. Files live in
`CHAT_IMAGE_STORAGE_DIR`. The production backend image defaults to
`/var/lib/mortis/portraits/chat-images` inside the persistent media volume. A recursive
backup of that volume includes originals (`.img`), thumbnails (`.thumb`) and pending uploads.

Complete character resets queue originals and thumbnails before removing their database
rows. A minute timer drains up to ten batches of 50 retired or expired uploads per pass.
Storage errors defer the affected keys for five minutes. Files that lost their references
before this change need a separate storage reconciliation.

### Gallery

`POST /gallery` stores one static PNG, JPEG or WebP (`file`, at most 10 MiB and 4096×4096)
for the signed-in account and returns `{id, contentType, width, height, createdAt, canDelete}`.
The gallery is public: both `GET` endpoints work without signing in and cover the images of
every account. Uploading requires an account, and only the uploader or an ADMIN can delete an
image, which each response reports as `canDelete`. Unlike chat images and portraits, images are
not re-encoded, but metadata such as EXIF location is removed. Images stored before the gallery
became public keep it on disk and lose it when served. A JPEG or transparent PNG
thumbnail (long edge 720 or 480 px) is generated with the photo's EXIF orientation applied.
`GET /gallery?cursor=&imageId=` returns 50 images, newest first, with the total and, when
`imageId` lies outside the page, that image as `focused`. `GET /gallery/{id}[?variant=thumbnail]`
reads the bytes with a private ETag and `DELETE /gallery/{id}` removes the image; a minute
timer then deletes its files. An account at `GALLERY_MAX_BYTES` gets 409 `gallery_full`.
Files live in `GALLERY_STORAGE_DIR`, in production `gallery/` inside the media volume.

### Navigation and turn refresh

Authenticated `GET /api/v1/navigation/characters` and `GET /api/v1/navigation/conversations`
return up to 50 owned rows and an opaque `nextCursor` to pass as `cursor`. A deep link
can include `conversationId` or, for cards, `characterId` to resolve a focused row
independently of the page. Cards include the latest conversation ID, and omit prompt
and dialogue fields. The conversation page carries `imagesEnabled` from the backend.
Full document and legacy list endpoints remain available.

`GET /api/v1/characters/{id}/state/refresh` returns the state (including versions)
and a pending-work flag in one snapshot. The chat stops polling once no evaluation
or progression remains outstanding.

### Legacy import

`POST /imports/legacy` accepts the bounded version-1 browser snapshot described in
[legacy import reference](../frontend/README.md#legacy-import-and-compatibility). It validates/remaps IDs and commits
records plus owner-scoped durable receipts atomically. New import: 201; exact retry:
200 with `replayed:true`; overlap: 409. Deleted targets retain receipt tombstones.
Different users may independently import the same snapshot. Import never silently
mines browser storage, deletes originals, or generates replies.

## Data access conventions

- **JPA repositories** are for simple aggregate CRUD (characters, conversations,
  messages, users).
- **Raw SQL** (locking, `SKIP LOCKED` queues, set-based updates, reports) uses
  `JdbcTemplate` or `JdbcClient` and maps each row to a **record** with an explicit
  `RowMapper` that names every column, e.g. `rs.getObject("id", UUID.class)`.
  Single-column reads use the typed overloads (`queryForList(sql, Integer.class, …)`).
- **Do not** read rows as `Map<String, Object>` (`queryForList(sql, args)`,
  `queryForMap`) and cast values: a renamed column or changed type then fails only at
  runtime. Existing map-based reads are being converted incrementally.
- Keep SQL text, statement order and lock order unchanged when converting; several
  queues rely on locking a character before its child rows.

## PostgreSQL and Flyway migrations

Migration locations are [db/migration](src/main/resources/db/migration) (V1–V12, V15–V30),
[db/ownership-finalization](src/main/resources/db/ownership-finalization) (V13), and
[db/authentication](src/main/resources/db/authentication) (V14). Keep all three in
validation. Never edit applied migrations or use Hibernate schema updates.

V1–V3 cover core CRUD/import/generation; V4–V7 memory/vectors/state/summaries;
V8–V11 initiative/expression/lore/portraits; V12 users/nullable ownership/journal;
V13 seals owner constraints and completion; V14 provides JDBC session tables;
V15 adds optional character example dialogues; V16 adds character event progress
and reset epochs; V17 adds stable choice resolution receipts; V18 adds opt-in
deterministic conversation progression; V19 adds contextual event invitations;
V20 adds per-attempt character event scenes. The character event feature was later
removed; V26 drops its unused tables and the `natural_event_invitations_enabled` column.
Two of its tables stay in use: `character_event_epochs` holds the reset revision, and
`character_event_invitation_turns` records generation request IDs retired by a complete
reset. V21 adds the opt-in romance columns on `character_relationships`
and the `affection_change` progression ledger column; V22 adds `character_romance_events`
for confessions and break-ups; V23 adds `character_relationships.romance_style`; V24 adds `message_images` and
`chat_image_cleanup` for images users send in chat, and lets an image-only user message have empty text.
V25 requires the PostgreSQL `pg_trgm` extension and adds five indexes for message search,
latest conversations and image cleanup. The upgrade builds indexes while writers are
stopped. Allow disk space for the GIN index and time for a scan of existing messages.
V26 drops the retired character event tables (progress, invitations, scenes).
V27 adds `gallery_images` and `gallery_image_cleanup` for the image gallery.
V28 adds `daily_message_usage`, the message count of each MEMBER on its latest active UTC day.
V29 adds `characters.published_at` and `characters.copied_from_author` for publishing characters.
V30 adds the `GUEST` role with optional credentials, `characters.copied_from_id`, `guest_daily_usage`
and `guest_network_keys` for visitors without an account.
Normal startup **validates**, it does not migrate/bootstrap/backfill. It requires
COMPLETE ownership, a valid recorded initial administrator, constraints, and V30
before HTTP starts. Disabling Flyway fails startup; it is not a bypass.

### Coordinated backup and restore

Before maintenance on existing data, stop application writers/AI workers/imports/
uploads/cleanup and keep them stopped. Identify the actual DB target/schema and
absolute portrait, chat image and gallery paths. The production image stores all in the portrait
volume. For a source checkout or custom storage paths outside that volume, also archive
the entire `CHAT_IMAGE_STORAGE_DIR` and `GALLERY_STORAGE_DIR` and restore them to the corresponding staging paths.
Back up PostgreSQL and all image directories together. Commands below are operator
procedures, not tests; use a new private destination and verify each command succeeds.

```sh
umask 077
# Choose a NEW destination; mkdir refuses an existing directory.
PRIVATE_BACKUP_DIR="$HOME/Backups/mortis-ai/operator-selected-new-backup"
mkdir -m 700 "$PRIVATE_BACKUP_DIR" || exit 1
# Set PORTRAIT_BACKUP_SOURCE to the actual absolute storage directory first.
pg_dump -h "${DB_HOST:-127.0.0.1}" -p "${DB_PORT:-5432}" \
  -U "${DB_USER:?Set DB_USER}" -d "${DB_NAME:-mortis_ai}" -W \
  --format=custom --file="$PRIVATE_BACKUP_DIR/mortis.dump" || exit 1
tar -C "${PORTRAIT_BACKUP_SOURCE:?Set the absolute portrait directory}" \
  -cpf "$PRIVATE_BACKUP_DIR/portraits.tar" . || exit 1
pg_restore --list "$PRIVATE_BACKUP_DIR/mortis.dump"
```

Ensure the backup parent exists first. If `mkdir` fails, stop; do not run later
commands against an existing backup. Protect session data and all archives; do
not enable shell tracing or print secrets. Archive inventory is not a restore test.
Restore into a separately provisioned **empty staging database** and new portrait
directory, never over the original to test a backup:

```sh
pg_restore --exit-on-error --no-owner \
  -h "${RESTORE_HOST:?Set isolated staging host}" \
  -p "${RESTORE_PORT:?Set isolated staging port}" \
  -U "${RESTORE_USER:?Set staging user}" \
  -d "${RESTORE_DATABASE:?Set isolated empty staging database}" \
  "$PRIVATE_BACKUP_DIR/mortis.dump"
# Create a new private staging image directory before extraction.
tar -xpf "$PRIVATE_BACKUP_DIR/portraits.tar" \
  -C "${RESTORE_PORTRAIT_DIR:?Set new staging portrait directory}"
```

Staging needs compatible PG17/pgvector and extension privileges. Confirm identities,
rows/IDs, sequence values, ownership, portrait keys/checksums and runtime verification
in isolation. Restore database and files from matching snapshots. Before new writes,
rollback can restore the coordinated pair while stopped; after new writes, an old
restore would discard them and requires reviewed recovery/forward repair.

### Explicit installation and upgrades

Build the packaged JAR and export the target's trusted datasource environment first.
CLI commands start no Spring application context, HTTP, or AI workers. Every command
requires `--confirm-database=HOST:PORT/DATABASE` matching the configured JDBC URL;
this acknowledges a target, not backup validity. Mutations also require
`--acknowledge-backup=true`. Embedded credentials/URL query options are rejected.
Use the actual target instead of copying development defaults blindly.

For a fresh database or an existing pre-ownership workspace, run these commands in
order from the repository root after verified backups:

```sh
java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=prepare --confirm-database=HOST:PORT/DATABASE --acknowledge-backup=true
java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=bootstrap --confirm-database=HOST:PORT/DATABASE --acknowledge-backup=true
java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=backfill --confirm-database=HOST:PORT/DATABASE --acknowledge-backup=true
java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=finalize --confirm-database=HOST:PORT/DATABASE --acknowledge-backup=true
java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=upgrade-security --confirm-database=HOST:PORT/DATABASE --acknowledge-backup=true
java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=verify-security --confirm-database=HOST:PORT/DATABASE
java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=upgrade-schema --confirm-database=HOST:PORT/DATABASE --acknowledge-backup=true
java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=verify-schema --confirm-database=HOST:PORT/DATABASE
```

`prepare` migrates to V12. `bootstrap` interactively creates the initial ADMIN with
hidden password confirmation; use a terminal and packaged JAR, not Maven launching.
Backfill assigns only NULL roots to that administrator and rejects conflicting
owners. Finalize applies V13 atomically with COMPLETE; upgrade-security applies V14.
`upgrade-schema` applies the current application schema (V30) after ownership
completion; `verify-schema` validates it without migrating. Already verified V14–V18
installations need only these last two commands, after coordinated verified backups
and with writers stopped. Do not repeat bootstrap/backfill or run migrations from
normal startup. No migration has to be run to build or unit-test the application.

Optional `--bootstrap-file=/absolute/private/file` is accepted only by bootstrap:
exactly three UTF-8 lines (email, display name, password), operator-owned regular
0600/0400 file, no symlink, operator-owned parent not group/world writable. Create
with a trusted secret mechanism; never put passwords in shell arguments/history.
Remove after bootstrap. Identical bootstrap retries verify, never overwrite accounts.

#### Member accounts

These commands work on a completed installation while the application runs. Each needs a
terminal and prompts for the email (and password), so nothing reaches shell history:

| `--installation-command=` | Effect                                                                           |
| ------------------------- | -------------------------------------------------------------------------------- |
| `create-member`           | Adds an ACTIVE MEMBER with an email, display name and 15–1024 character password |
| `reset-password`          | Replaces the password of any account, the administrator included                 |
| `disable-member`          | Blocks sign-in and ends sessions; all data is kept                               |
| `enable-member`           | Reverses `disable-member`                                                        |

All take `--confirm-database` and `--acknowledge-backup=true`. Members change their own
password under Settings.

Journal: UNINITIALIZED → BOOTSTRAPPED → BACKFILLED → COMPLETE. `status` reads only
the journal, not completion safety. Recover by checking target/backups and resuming
prepare/bootstrap/backfill/finalize as appropriate; each operation is atomic.
`verify` checks ownership through V13, `verify-security` checks V14 security, and
`verify-schema` validates the installed V30 schema. For application releases, the
release tool checks live migration history and invokes `verify-release-schema`
from the selected backend image, with one [pinned legacy exception](../deploy/PRODUCTION_UPDATE.md#schema-evidence).
Do not use status as a deployment gate. Never run Flyway clean, drop volumes,
truncate tables, disable constraints, or repair checksums to hide a failure. Never
run the old unauthenticated runtime against a migrated multi-user database.

## Testing

`ApiContractIT` fails when the controllers drift from the committed
[REST contract](../api/README.md) `api/openapi.json`; regenerate it with
`./mvnw verify -Pintegration -Dit.test=ApiContractIT -Dapi.contract.update=true`.

From `backend/`, use the wrapper with JDK25:

```sh
./mvnw compile
./mvnw test
./mvnw --batch-mode --no-transfer-progress clean verify -Pintegration
# Focused packaged startup, security, installation and ownership checks:
./mvnw verify -Pintegration \
  -Dit.test=SecurityIT,RuntimeStartupIT,InstallationCliIT,OwnershipMigrationIT
```

Java sources (`src/main`, `src/test`, `scripts/`) are formatted with Spotless using
palantir-java-format. Run `./mvnw spotless:apply` before committing; `verify` runs
`spotless:check` and fails on unformatted code, so CI enforces it. To keep `git blame`
useful across the one-time reformat, run once per clone from the repository root:
`git config blame.ignoreRevsFile .git-blame-ignore-revs`.

Surefire unit/MVC/provider tests require no real DB/key. Failsafe `*IT` tests require
Docker and disposable PG17/pgvector; they use fake providers, not the Compose DB.
Missing Docker fails rather than silently skipping integration verification.
Tests include persisted sessions/CSRF, ownership, nested IDs, workers, migrations,
portrait security, export consistency, receipt replay and the packaged startup gate.
Backend CI runs `verify -Pintegration`; reports are in `target/surefire-reports`
and `target/failsafe-reports`. No backend formatter/static-analysis plugin is configured.

Real browser/full-stack checks use the guarded disposable harness; follow its
[clean-environment commands and safety checks](../frontend/README.md#disposable-full-stack-environment).
Run OpenAI and xAI suites sequentially; they share ports/build output. Never point
these fixtures at development data or real provider keys. Fake-provider success
establishes contracts/persistence, not live account access or model quality.

## Troubleshooting and operational notes

- Startup validation failure: inspect confirmed target, Flyway locations/checksums,
  installation state and V30; use explicit maintenance, not automatic migration.
- Local login does not persist: check loopback bind and local-only Secure override;
  keep HttpOnly/SameSite and production Secure. Restart to apply environment changes.
- 403: distinguish csrf_invalid from forbidden; obtain fresh CSRF after login/logout.
  Never auto-replay an unsafe/paid request after reauthentication.
- Generation failure: distinguish application-session errors from provider key,
  permissions, quota, model, timeout, and unavailable errors; inspect safe codes.
- Portrait failures: verify actual absolute path, POSIX filesystem support and private
  permissions; restore matching DB/files, then use bounded ADMIN cleanup if needed.
- A crash may leave private `mortis-export-*.tmp` files in the JDK temp directory;
  inspect/remove only stale export files while stopped. Protect plaintext downloads.
- Deploy behind one HTTPS browser origin. Keep Java/PostgreSQL private; enforce
  proxy body/rate limits, SSE flushing/timeouts and strip client forwarding headers.
  `server.forward-headers-strategy=none` intentionally ignores those headers.
- CORS defaults empty; exact allowed origins do not make SameSite=Lax cross-site auth.
  Do not weaken cookie settings merely to accommodate a proxy or cross-origin UI.
- Keep framework DEBUG body/bind logging off for private traffic. Never log secrets,
  session identifiers, CSRF tokens, raw prompts, private reasoning or provider bodies.
- CLI help currently names retired authentication guides in two error messages;
  installation/recovery procedures now live in this README. Those Java messages
  require a separate source change; no production behavior is changed by this guide.
