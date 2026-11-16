# Mortis AI Backend

> Authentication Phase 2A is a maintenance-only release. Normal API startup is
> disabled until authentication/authorization are implemented. Follow
> [AUTH_PHASE_2A.md](AUTH_PHASE_2A.md) for backups, explicit administrator bootstrap,
> ownership backfill/finalization and recovery before using the older run commands below.

Independent REST API foundation built with Java 25 LTS, Spring Boot 4.1.2, Maven,
Spring MVC, JPA, Jakarta Validation, Flyway, and PostgreSQL 17. Library and test
framework versions come from Boot's BOM; the wrapper pins Maven 3.9.11.

The React Router frontend connects through server loaders/actions and a server-only
API client. The dedicated generation endpoint saves user messages, streams text from the configured OpenAI or xAI provider, and
persists completed assistant replies. See [frontend integration notes](../frontend/INTEGRATION.md). Existing browser
snapshots are preserved. Step 7.1 adds a confirmed, atomic legacy import with
durable receipts; see [the import guide](../frontend/LEGACY_IMPORT.md). See [STREAMING.md](STREAMING.md) for backend-only API key configuration, SSE,
cancellation, retries, costs, and limits. CRUD/import work without an API key.

Step 9 adds persistent character memory and opt-in local extraction. See
[MEMORY.md](MEMORY.md) for the V4 schema, REST endpoints, retrieval budgets,
privacy controls, and extraction limitations.

See [Step 10 semantic memory](SEMANTIC_MEMORY.md) before starting this version:
PostgreSQL needs the pgvector-enabled PG17 image for Flyway V5. The existing volume
is preserved; embeddings remain off until explicitly configured.

[Character state](CHARACTER_STATE.md) documents V6 relationship/emotion records,
manual controls, lazy decay and explicit version-checked evaluation.

[Conversation summaries](CONVERSATION_SUMMARIES.md) documents V7 completion-order
metadata, bounded rolling coverage, manual controls and explicit provider jobs.

## Select an AI provider

Set `LLM_PROVIDER=openai` (the default) with `OPENAI_API_KEY`, or
`LLM_PROVIDER=xai` with `XAI_API_KEY`, in the root `.env`. Obtain an xAI key
and configure API credits in the [xAI console](https://console.x.ai/).
Export the environment and restart Spring Boot after switching providers.
Only the selected key is required. There is no automatic fallback or frontend
provider selector. Unknown provider names prevent startup; missing selected
credentials produce a safe configuration error when generating a reply.

xAI defaults to `grok-4.7` through `POST https://api.x.ai/v1/responses`.
See [the streaming guide](STREAMING.md) for all settings, compatibility,
billing, cancellation/retry semantics, and verification limitations.
Automated full-stack checks use fake HTTP providers and a disposable database:
run `pnpm --dir frontend test:e2e:fullstack` for OpenAI, then
`pnpm --dir frontend test:e2e:xai` for xAI. Run them sequentially; both use
ports 4174, 4198, and 8089. They make no paid provider requests.

## Prerequisites

- JDK 25 LTS; verify `java -version` and `./mvnw -version` use the intended JDK.
- Docker with Compose v2 for the development database and PostgreSQL integration
  tests. Docker Desktop must be running, not merely installed.
- Internet access on the first Maven build and PostgreSQL image pull.

The checked-in `.java-version` declares Java 25. Set `JAVA_HOME` with your usual
JDK manager if needed. No system Maven installation is required: use `./mvnw`
(or `mvnw.cmd` on Windows). The official script-only wrapper downloads Maven on
first use; no wrapper JAR needs to be committed.

Use an installed JDK 25 LTS distribution, such as Eclipse Temurin. On macOS,
select it for your current shell before running Maven:

```sh
export JAVA_HOME="$(/usr/libexec/java_home -v 25)"
export PATH="$JAVA_HOME/bin:$PATH"
java -version
./mvnw -version
```

Both commands should report Java 25. A version file alone does not change an
already running shell's `JAVA_HOME`. Maven compiles for Java 25, and backend CI
uses Temurin 25; older JDKs can no longer compile or run the resulting artifact.

## Start PostgreSQL and the API

From the repository root:

```sh
cp .env.example .env
```

Edit `.env` and set your own `DB_PASSWORD`. For example, generate a local value
with `openssl rand -hex 24` and paste it into the file. The empty example value
is intentional: Compose refuses to start without a password. Do not commit `.env`.
Use shell-compatible values; a generated hexadecimal password works for both
Compose and the following shell commands.

```sh
# From the repository root, export this trusted local file into your shell.
set -a
. ./.env
set +a

docker compose up -d --wait postgres
cd backend
./mvnw spring-boot:run
```

Compose reads the root `.env` automatically. Spring Boot does not: export its
variables before running the application. On Windows, set the equivalent process
environment variables in your shell and run `mvnw.cmd spring-boot:run`.

The API defaults to `http://127.0.0.1:8080`. PostgreSQL is published only at
`127.0.0.1:5432`, with a health check and the named `postgres_data` volume. Only
PostgreSQL runs in Compose; the API runs on your host JVM.

From the repository root:

```sh
docker compose stop postgres       # Stop and preserve data
# Or remove the container/network, preserving the named volume:
docker compose down
```

`docker compose down --volumes` also deletes the database. Use it only when you
intend to discard local data.

## Environment

| Variable      | Default / requirement | Purpose                   |
| ------------- | --------------------- | ------------------------- |
| `DB_HOST`     | `127.0.0.1`           | Host reachable by the JVM |
| `DB_PORT`     | `5432`                | Local PostgreSQL port     |
| `DB_NAME`     | `mortis_ai`           | Database name             |
| `DB_USER`     | Required              | Database user             |
| `DB_PASSWORD` | Required; set locally | Database password         |
| `APP_HOST`    | `127.0.0.1`           | API bind address          |
| `APP_PORT`    | `8080`                | API port                  |

Keep PostgreSQL and API database settings aligned. No default password, real
credential or cloud service is included. Frontend server configuration is in
[frontend/.env.example](../frontend/.env.example).

## Build and test

Run from `backend/`:

```sh
./mvnw compile
./mvnw test
./mvnw clean verify
./mvnw verify -Pintegration
```

`test` runs service unit tests and Spring MVC contract/validation tests without a
database. These are not proof of PostgreSQL behavior.

`verify -Pintegration` also packages the executable JAR and runs `BackendIT` with
an isolated Testcontainers PostgreSQL 17 database. It boots the full application
on a random HTTP port, applies Flyway, validates Hibernate mappings, and exercises
CRUD, foreign-key detachment/cascade behavior, immutable metadata, ordering,
reference validation, and concurrent message appends through real HTTP requests.
It does not use the Compose database or your development credentials. A stopped
or missing Docker daemon causes a clear failure; the integration suite is never
silently skipped. No H2 dependency or alternate test schema is used.

The backend GitHub Actions workflow uses Java 25 and runs this full verification.
Surefire and Failsafe reports are in `target/`; failed CI runs retain reports for
seven days. The existing frontend workflow is unchanged.

To run the packaged application after exporting the database environment:

```sh
java -jar target/mortis-ai-backend-0.0.1-SNAPSHOT.jar
```

## Persistence and transactions

Packages follow features: `character`, `conversation`, `message`, and shared
`common.exception`. Controllers validate HTTP input and delegate to concrete
services with constructor injection. Responses use DTO records, never entities.

Flyway applies `src/main/resources/db/migration/V1__create_initial_schema.sql` at
startup. Hibernate uses `ddl-auto=validate`, not schema creation/update. Step 7.1 adds `V2__add_legacy_import_receipts.sql` for import receipts and source-ID
uniqueness. V1 and existing records are unchanged. Keep applied migrations immutable
and use a subsequent migration for future schema changes.

Entities have UUID IDs and UTC `Instant` timestamps stored as PostgreSQL
`timestamptz` with microsecond precision. IDs and creation times are never client
supplied or editable. Read operations use read-only transactions. Writes use
service-level transactions:

- Deleting a character uses `ON DELETE SET NULL`: conversations retain titles,
  timestamps, IDs, and messages.
- Deleting a conversation uses `ON DELETE CASCADE`: its messages are removed in
  the same database transaction.
- Creating a message locks its parent conversation, inserts the message, and
  advances `updatedAt` together. A microsecond increment handles a coarse or
  backward-moving clock. Title updates take the same lock and preserve
  `updatedAt`, matching the frontend's rename semantics.

Character lists sort by `(createdAt DESC, id DESC)`. Conversation lists sort by
`(updatedAt DESC, id DESC)`. Messages sort by `(createdAt ASC, id ASC)`. Matching
indexes and explicit UUID tie-breakers keep ordering deterministic.

## API contract

All routes begin with `/api/v1`. Successful list operations return JSON arrays.

| Method | Path                           | Behavior                                        |
| ------ | ------------------------------ | ----------------------------------------------- |
| GET    | `/characters`                  | List characters                                 |
| GET    | `/characters/{id}`             | Get one character                               |
| POST   | `/characters`                  | Create; returns 201 and a Location header       |
| PUT    | `/characters/{id}`             | Replace supported character fields; returns 200 |
| DELETE | `/characters/{id}`             | Delete/detach conversations; returns 204        |
| GET    | `/conversations`               | List conversations by recency                   |
| GET    | `/conversations/{id}`          | Get one conversation                            |
| POST   | `/conversations`               | Create; returns 201 and a Location header       |
| PUT    | `/conversations/{id}`          | Rename only; returns 200                        |
| DELETE | `/conversations/{id}`          | Delete with messages; returns 204               |
| GET    | `/conversations/{id}/messages` | Chronological messages; missing parent is 404   |
| POST   | `/conversations/{id}/messages` | Append an immutable message; returns 201        |

Input rules:

- Character `name` is required (80 characters maximum). Optional strings default
  to empty: `description` (500), `personality` (2,000), `systemPrompt` (4,000).
  `avatar` is null or `sparkles`, `moon`, `flower`, or `leaf`; a blank avatar
  normalizes to null. Prompts remain literal configuration and are never executed.
- A new conversation requires a nonblank `title` (160 maximum). `characterId`
  may be omitted/null for generic chats or reference an existing character.
- Rename requests accept only `title`. Character reassignment is not supported.
- Messages require `role: "USER" | "ASSISTANT"` and nonblank `content` (16,000
  maximum). Leading/trailing whitespace is stripped; internal newlines remain.
- Unknown request fields are rejected. Timestamps and IDs are response-only.
- Backend roles are uppercase as specified by this API. Existing frontend roles
  remain lowercase; the frontend API response adapter maps those roles explicitly.

Client-created `ASSISTANT` messages are **untrusted local prototype data**. They
must not be treated as authoritative AI output in production. There is currently
no authentication, authorization, user ownership, pagination, or production deployment safeguards. Keep this prototype on loopback; deployment and trust
boundaries must be addressed in a later step.

### Explicit legacy import

`POST /api/v1/imports/legacy` accepts the bounded version-1 snapshot described in
[LEGACY_IMPORT.md](../frontend/LEGACY_IMPORT.md). It validates nested records,
relationships, and timestamps; remaps source IDs; preserves ordering; and commits
all records plus a durable receipt in one transaction. New imports return 201;
identical retries return 200 with `replayed: true`. Overlapping snapshots return
409 `legacy_import_overlap`; invalid snapshots return 400, oversized bodies 413.
The receipt's typed mapping lists and adjusted timestamp count are response-only.
Legacy import does not automatically import, delete source data, synchronize edits,
or generate AI replies. The separate generation endpoint is documented in
[STREAMING.md](STREAMING.md).

### Example requests

With the API running:

```sh
curl -i http://127.0.0.1:8080/api/v1/characters

curl -i -X POST http://127.0.0.1:8080/api/v1/characters \
  -H 'Content-Type: application/json' \
  -d '{"name":"Luna","description":"A calm companion","avatar":"moon","personality":"Kind","systemPrompt":"Configuration only"}'

curl -i -X POST http://127.0.0.1:8080/api/v1/conversations \
  -H 'Content-Type: application/json' \
  -d '{"title":"Generic chat","characterId":null}'
```

Copy IDs from the responses into these variables:

```sh
character_id='replace-with-character-uuid'
conversation_id='replace-with-conversation-uuid'

curl -i -X POST http://127.0.0.1:8080/api/v1/conversations \
  -H 'Content-Type: application/json' \
  -d "{\"title\":\"Chat with Luna\",\"characterId\":\"${character_id}\"}"

curl -i -X POST "http://127.0.0.1:8080/api/v1/conversations/${conversation_id}/messages" \
  -H 'Content-Type: application/json' \
  -d '{"role":"USER","content":"Hello"}'

curl -i "http://127.0.0.1:8080/api/v1/conversations/${conversation_id}/messages"

curl -i -X PUT "http://127.0.0.1:8080/api/v1/conversations/${conversation_id}" \
  -H 'Content-Type: application/json' -d '{"title":"Renamed chat"}'

curl -i -X DELETE "http://127.0.0.1:8080/api/v1/characters/${character_id}"
curl -i "http://127.0.0.1:8080/api/v1/conversations/${conversation_id}"
```

### Errors

Errors use `application/problem+json` with RFC ProblemDetail fields and a stable
`code`. Validation adds an `errors` object keyed by request field:

```json
{
  "type": "urn:mortisai:error:validation_failed",
  "title": "Bad Request",
  "status": 400,
  "detail": "One or more fields are invalid.",
  "instance": "/api/v1/characters",
  "code": "validation_failed",
  "errors": { "name": "must not be blank" }
}
```

| Status            | Code                   | Meaning                                                   |
| ----------------- | ---------------------- | --------------------------------------------------------- |
| 400               | `validation_failed`    | Invalid required/length/preset fields                     |
| 400               | `invalid_request`      | Malformed JSON, invalid enum/body UUID, or unknown fields |
| 400               | `invalid_parameter`    | Invalid path/query parameter, including UUID              |
| 400               | `invalid_reference`    | Character reference does not exist                        |
| 404               | `resource_not_found`   | Character/conversation is missing                         |
| 409               | `database_conflict`    | A database constraint rejects the write, including races  |
| 503               | `database_unavailable` | Temporary data-access failure                             |
| 500               | `internal_error`       | Unexpected failure; details logged server-side            |
| Other HTTP errors | `http_error`           | Standard routing/method/media-type failure                |

SQL messages, stack traces, and internal exception details are not returned.

## Spring Boot 4.1.2 compatibility

The backend was upgraded from Spring Boot 3.5.16 to 4.1.2 and subsequently from
Java 21 to Java 25 LTS. PostgreSQL 17, Maven 3.9.11, the existing REST contracts,
and Flyway V1 are retained. No schema
change or data migration is required. Do not edit applied migration files or
recreate the database volume to upgrade the framework.

Boot manages Spring Framework 7, Hibernate 7, Jackson 3, JUnit Jupiter 6, and
Testcontainers 2. Dependency versions are not overridden. The modular starters
are `spring-boot-starter-webmvc`, `spring-boot-starter-data-jpa`,
`spring-boot-starter-validation`, and `spring-boot-starter-flyway`; PostgreSQL's
driver and Flyway database module remain explicit dependencies.

MVC tests use `spring-boot-starter-webmvc-test` and its relocated `@WebMvcTest`.
The existing HTTP integration tests retain `TestRestTemplate` with its Boot 4
package, explicit `@AutoConfigureTestRestTemplate`, and test-scoped
`spring-boot-resttestclient` / `spring-boot-starter-restclient` dependencies.
Testcontainers uses its renamed `testcontainers-junit-jupiter` and
`testcontainers-postgresql` artifacts and non-generic PostgreSQL container type.

Jackson 3 uses `spring.jackson.datatype.datetime.write-dates-as-timestamps=false`
to preserve ISO 8601 timestamp strings. Strict unknown-field rejection remains
enabled through `spring.jackson.deserialization.fail-on-unknown-properties`.
Default web-error detail suppression now uses `spring.web.error.*` rather than
the old `server.error.*` prefix. There is no Jackson 2 compatibility dependency
or property-migration helper left in the application.

The same unit, MVC, PostgreSQL integration, and live HTTP smoke assertions check
DTO normalization, errors, immutable metadata, ordering, deletion rules, and
transaction behavior after the upgrade. Maven 3.9.11 may warn about Guice's use
of the terminally deprecated `sun.misc.Unsafe` API on JDK 25. Mockito may also
emit its JVM dynamic-agent warning during tests. Neither warning affects the
verified build or test results. Local startup/environment commands and the
limitations described above are unchanged.

References: [Boot 4.0 migration guide](https://github.com/spring-projects/spring-boot/wiki/Spring-Boot-4.0-Migration-Guide)
and [Boot 4.1 release notes](https://github.com/spring-projects/spring-boot/wiki/Spring-Boot-4.1-Release-Notes).

## Troubleshooting

- **Wrong Java version:** set `JAVA_HOME` to JDK 25 and check `./mvnw -version`.
- **Cannot connect to Docker:** start Docker Desktop/the daemon and rerun
  `./mvnw verify -Pintegration`. Unit tests remain available without Docker.
- **Database connection refused:** confirm `docker compose ps`, the published
  localhost port, and exported `DB_HOST`/`DB_PORT`. Inspect `docker compose logs postgres`.
- **Missing password/user:** fill root `.env` and export it into the JVM's shell.
- **Authentication failure after changing `.env`:** PostgreSQL only initializes
  credentials on an empty volume. Restore the original local credentials or
  intentionally recreate the development volume after saving needed data.
- **Port occupied:** change `DB_PORT` or `APP_PORT` in `.env` and re-export it.
- **Migration/validation failure:** check the database/schema and Flyway history;
  add corrective migrations instead of enabling Hibernate schema updates.

[Character initiative](CHARACTER_INITIATIVE.md) documents V8 defaults, the character
editor setting and bounded guidance shared by OpenAI and Grok.

[Character expression](CHARACTER_EXPRESSION.md) documents V9 preferences, versioned
roleplay text, incremental rendering, persistence and reasoning boundaries.

[Lorebooks](LOREBOOK.md) documents V10 character-scoped authored knowledge, versioned
CRUD, literal activation, budget headroom and preview.

[Character portraits](CHARACTER_PORTRAITS.md) documents V11, local file storage,
validated PNG/JPEG/WebP uploads, cleanup recovery and backup requirements.

[Step 16 verification](STEP_16_VERIFICATION.md) records test results, file inventory
and deployment limitations.

[Chat search and export](CHAT_SEARCH_EXPORT.md) documents persisted-message search,
keyset pagination, bounded message windows, export schemas and private resource limits.

[Step 17 verification](STEP_17_VERIFICATION.md) records test counts, changed files
and operational limitations.
