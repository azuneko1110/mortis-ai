# Authentication Phase 2A: database ownership foundations

> Historical Phase 2A guide. Phase 2B replaces its maintenance-only runtime gate
> with authenticated, validated startup after V14. See [AUTH_PHASE_2B.md](AUTH_PHASE_2B.md)
> for the current startup and upgrade contract; the ownership workflow below remains explicit.

This release is **maintenance-only**. It does not implement authentication,
sessions, invitations, authorization, quotas or frontend account UI. Normal
`java -jar` / `spring-boot:run` startup exits with status 2 **before connecting to
PostgreSQL or starting HTTP, Flyway, recovery listeners, AI workers or portrait
cleanup**. Keep the frontend stopped or private too. Database completion does not
enable API startup; Phase 2B/2C must protect requests before this gate is replaced.

## Repository findings and schema

The prior schema ends at V11. V1 has globally identified characters and
conversations, messages cascading from conversations, and character deletion
setting the conversation's character reference to null. V2 imports use globally
unique fingerprints and source IDs; receipts intentionally survive target deletion.
V4–V7 attach memory/state/summary data to characters, conversations and generation
receipts. V11 stores portrait metadata in PostgreSQL and PNG objects separately in
`PORTRAIT_STORAGE_DIR`. These relationships and all historical migrations remain
unchanged except the explicitly replaced ownership-related constraints in V13.

- **V12**, in `src/main/resources/db/migration`: adds `app_users`, singleton
  `installation_state`, nullable `owner_id` FKs on characters, conversations,
  import receipts and import items, unique `(owner_id,id)` on characters, and
  owner-prefixed character/conversation order indexes. Creates the shared
  `validate_workspace_ownership()` validation function. No administrator or
  ownership default is created.
- **V13**, in the separate `db/ownership-finalization` location: requires a
  validated BACKFILLED installation, revalidates under table locks, requires all
  four ownership columns, replaces the character FK with
  `(owner_id,character_id) → characters(owner_id,id) ON DELETE SET NULL (character_id)`,
  replaces import primary keys with `(owner_id,fingerprint)` and
  `(owner_id,entity_type,source_id)`, adds the composite import receipt FK/index,
  and marks COMPLETE. DDL, completion marker and Flyway history commit together.

No root IDs, timestamps, content, completion sequences, summary cursors, moods,
relationship values, memory vectors or portrait objects are rewritten.
User deletion is restricted, not cascaded into a private workspace.

The installation journal is:

`UNINITIALIZED → BOOTSTRAPPED → BACKFILLED → COMPLETE`

Fresh and existing installations both begin UNINITIALIZED. A fresh installation
has no workspace rows; existing installations retain their unowned rows until
explicit backfill. BOOTSTRAPPED and BACKFILLED are recoverable intermediate states,
not permission to serve requests. Status reports the journal only; `verify` checks
the journal, data, Flyway history, NOT NULL columns and owner-aware foreign keys/unique constraints together.

## User identity and password storage

Email addresses are stripped of surrounding Unicode whitespace, validated against
a deliberately ASCII email policy with a dotted domain, limited to 254 total
characters / 64 local-part characters, and normalized with `Locale.ROOT` lowercase.
Original trimmed spelling is retained. Dots and `+` aliases are not transformed.
Internationalized domains must be supplied as ASCII punycode. Unicode local parts
are not supported initially. The database enforces normalized-email uniqueness,
roles ADMIN/MEMBER, statuses ACTIVE/DISABLED, nonnegative security versions and
versioned Argon2id hash prefixes. No API secrets belong in this table.

Passwords are 15–1024 characters, retain spaces and are never command arguments.
Control characters are rejected. Encoding uses `{argon2}` followed by the Argon2id
PHC representation: 16-byte random salt, 32-byte output, 19 MiB memory, two
iterations, one lane. Each account stores only the salted hash. Tune parameters on
the eventual server before public deployment.

Dependencies added: Boot-managed `spring-security-crypto` (7.1.2 with the current
BOM) and `bcprov-jdk18on` 1.87, required by Spring's Argon2 encoder. No security
starter, login filters or default credentials are introduced. See the official
[Spring password storage documentation](https://docs.spring.io/spring-security/reference/features/authentication/password-storage.html)
and [Bouncy Castle release](https://www.bouncycastle.org/download/bouncy-castle-java/).

## Before touching an existing installation

These are **operator instructions**, not operations performed by the agent.
Only disposable Testcontainers databases are used by the automated tests.

1. Stop the frontend, backend, imports, uploads and all background work. Do not
   run an older backend against the database while migrating.
2. Record the actual PostgreSQL host, port, database and schema. Identify the
   absolute portrait directory used by the old backend process; a relative path
   is relative to that process's working directory, not necessarily the repo root.
3. Make a private PostgreSQL custom-format backup using `pg_dump` and a separate
   complete portrait-directory backup while writes/cleanup remain stopped.
4. Restore both into an isolated staging environment and verify them. Record row
   counts/IDs, completion-sequence values, portrait keys and object checksums.
5. Keep verified backups outside the database/portrait volume being changed.

Example backup commands, after exporting your existing DB configuration and
setting `PRIVATE_BACKUP_DIR` and the absolute `PORTRAIT_BACKUP_SOURCE` yourself:

```sh
umask 077
pg_dump -h "${DB_HOST:-127.0.0.1}" -p "${DB_PORT:-5432}" \
  -U "${DB_USER:?Set DB_USER}" -d "${DB_NAME:-mortis_ai}" -W \
  --format=custom --file="${PRIVATE_BACKUP_DIR:?Set a private backup directory}/mortis.dump"
tar -C "${PORTRAIT_BACKUP_SOURCE:?Set the previous absolute portrait directory}" \
  -cpf "${PRIVATE_BACKUP_DIR}/portraits.tar" .
pg_restore --list "${PRIVATE_BACKUP_DIR}/mortis.dump"
```

`--list` checks the archive inventory; it is **not** a restore rehearsal. Restore
into a separate empty staging database and verify application data and image
checksums there. Do not restore onto the original database to test a backup.
Do not print environment variables or enable shell tracing around credentials.

## Build and explicit maintenance commands

From the repository root, build without starting the application:

```sh
cd backend
./mvnw --batch-mode --no-transfer-progress -DskipTests package
cd ..
```

The command reads the existing environment-backed `application.yml` datasource
configuration: `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` (or equivalent
`SPRING_DATASOURCE_*` environment overrides). It does not load `.env` automatically.
Load configuration using your existing trusted local procedure; no API keys are
needed. It deliberately creates no Spring application context.

Every operation requires `--confirm-database=HOST:PORT/DATABASE` matching the JDBC
URL. Use the actual configured target; the sample below matches repository defaults.
This is an explicit target acknowledgement, not proof that a backup exists.
Mutating commands also require `--acknowledge-backup=true`.
URLs with embedded credentials or query options are rejected by this minimal CLI.

Run these commands **only after making and verifying backups**:

```sh
java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=prepare \
  --confirm-database=127.0.0.1:5432/mortis_ai --acknowledge-backup=true

java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=bootstrap \
  --confirm-database=127.0.0.1:5432/mortis_ai --acknowledge-backup=true

java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=backfill \
  --confirm-database=127.0.0.1:5432/mortis_ai --acknowledge-backup=true

java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=finalize \
  --confirm-database=127.0.0.1:5432/mortis_ai --acknowledge-backup=true

java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=verify \
  --confirm-database=127.0.0.1:5432/mortis_ai
```

`prepare` explicitly applies/validates V1–V12. `bootstrap` asks for email, display
name, hidden password and confirmation in a real terminal. Maven process launching
may not provide `System.console()`; use the packaged JAR for interactive bootstrap.

For a noninteractive terminal, optionally append
`--bootstrap-file=/absolute/private/bootstrap-input`. The file must be an
operator-owned regular file, mode 0600 or 0400, without symlinks, in an
operator-owned directory that is not writable by group or other users. It contains
exactly three UTF-8 lines: email, display name, password (optional final newline).
Create it using a trusted local editor/secret mechanism with restrictive creation
permissions; never use a password-bearing shell command or commit the file.
Remove it after bootstrap. Password arrays/buffers are cleared where practical;
JVM immutable decoding/encoder internals cannot guarantee complete memory erasure.

Bootstrap locks the singleton journal in one database transaction. Identical
retries verify the existing identity/password and return success without changing
it. Conflicting attempts fail; concurrent first attempts cannot create a second
initial administrator. An uninitialized database that already contains accounts
requires explicit operator investigation, not automatic adoption.

Backfill locks the journal and ownership roots, refuses any existing non-null
owner different from the bootstrap administrator, updates only NULL owners, and
validates before committing BACKFILLED. Validation includes generation message
associations, memory provenance, extraction/evaluation turn associations, import
ownership and any still-present import targets. Missing import target rows remain
valid tombstones because deleting records must not permit reimport.

`finalize` loads both migration locations through V13 and revalidates under table
locks. No NULL owner defaults remain. A conversation can reference only its
owner's character; character deletion clears only `character_id`, keeping its
owner, history, summaries and receipts.

## Fresh installation

Follow the same five commands against the confirmed empty database. `prepare`
does not create a default account. Bootstrap is explicit, backfill validates the
empty workspace, and finalization installs the same constraints. Do not bypass
bootstrap simply because there are no existing characters.

## Completion and interrupted recovery

Read the journal without mutating it:

```sh
java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=status --confirm-database=127.0.0.1:5432/mortis_ai
```

- **No V12/journal:** after checking the target/backup, rerun `prepare`.
- **UNINITIALIZED:** run explicit `bootstrap`; never insert a default administrator.
- **BOOTSTRAPPED:** rerun `backfill`. On conflict, stop and investigate in staging;
  no existing non-null owner is overwritten by the command.
- **BACKFILLED:** rerun `finalize`; this state alone is not completion.
- **COMPLETE:** run `verify`. Repeating finalize/backfill is safe; it cannot
  reassign owners. A status label alone is not sufficient evidence.

Each operation is atomic. PostgreSQL rolls failed bootstrap/backfill transactions
back. Failed V13 DDL and the completion marker roll back together; rerunning is
supported. Do not run `flyway clean`, truncate tables, edit applied migrations,
disable foreign keys, or use `repair` to conceal an error. Command failures are
sanitized and return nonzero; status returns zero for any readable journal state,
so deployment automation must use **verify**, not status, as its completion gate.

Rollback before new writes means restoring the coordinated database/portrait
backup while stopped. After future multi-user writes, restoring an old backup
would discard them; use a reviewed forward repair instead. Never reopen an old
unauthenticated backend against the migrated workspace.

## Phase 2B integration boundary and limitations

- Owner-aware character/conversation find/list/existence/locking repository methods
  and owned constructors are available. `owner_id` is not browser-controlled.
- The original constructors/services remain for existing legacy regression fixtures.
  They are not a safe runtime path after V13: unowned writes are rejected by the
  database, and the production entry point cannot start HTTP in Phase 2A.
- `OwnedImportRepository` provides owner-filtered receipts/source IDs and an
  owner-namespaced advisory lock key. The existing importer is **not** converted to
  an authenticated flow. Phase 2B must use the authenticated principal for every
  import insert, lookup, overlap check, replay response and lock; validate returned
  resource mappings against that owner while allowing legitimate deleted targets.
  It must not assign new imports to the bootstrap administrator implicitly.
- The normal Flyway location intentionally stops at V12. After V13, any future
  application startup configuration must include **both** locations for validation;
  otherwise V13 appears missing. Phase 2B must replace the maintenance-only entry
  gate, validate COMPLETE before serving, and implement every endpoint/worker's
  ownership enforcement before allowing users access.
- Existing `@SpringBootTest` fixtures deliberately construct their own disposable
  application contexts without invoking the production main method. Their existing
  HTTP tests exercise legacy chatbot behavior at V12; new migration/repository
  tests exercise sealed V13. Passing legacy tests is not evidence of authorization.
- No login, request filters, session/CSRF handling, user-management API, invitations,
  provider calls, portrait moves or frontend changes are included.

## Local verification (disposable databases only)

Docker must be available and Java must report version 25. Tests create independent
PostgreSQL 17/pgvector containers; they never use the configured developer database.

```sh
cd backend
java -version
./mvnw --batch-mode --no-transfer-progress test
./mvnw --batch-mode --no-transfer-progress verify -Pintegration
git diff --check
```

Focused foundation checks:

```sh
./mvnw --batch-mode --no-transfer-progress verify -Pintegration \
  -Dtest=InstallationTest -Dit.test=OwnershipMigrationIT,OwnedRepositoryIT
```

Coverage includes salted hashing, normalization, command output redaction, private
input files, duplicate/concurrent bootstrap, fresh installs, backfill rollback and
recovery, real owner FKs/uniqueness, cross-owner rejection, deletion semantics,
JPA owner-aware queries, owner-specific import keys, and before/after snapshots of
all 23 existing application tables plus portrait bytes and sequence values.
Historical migration tests are bounded at V11 so they continue testing their
original feature changes rather than unrelated later columns.

No backend formatter/static-analysis plugin is configured. Compilation, existing
unit/integration suites and `git diff --check` are the applicable checks. Frontend
contracts are unchanged. No test uses paid OpenAI or xAI APIs.
