# Isolated full-stack infrastructure (Phase 2C Step 8A)

This harness runs the actual PostgreSQL 17/pgvector, Spring Boot and React Router
SSR application, plus a deterministic local OpenAI/xAI-compatible provider. It
never loads development `.env` files, invokes Docker Compose, reuses database
volumes, or calls paid providers. Step 8B enables real feature and security E2E verification.

## Prerequisites and commands

Use Node 24, pnpm 10, Java 25 (`JAVA_HOME`), and a running local Docker engine with
a Unix-socket context. Dependencies must already be installed. The first run may
need Docker image and Maven artifact downloads. Run from the repository root:

```sh
# Supply your existing Java 25 installation path.
export JAVA_HOME=/path/to/java-25/Contents/Home

# A clean environment prevents inherited development database/provider settings.
# PATH must contain Node 24, pnpm, Docker and normal system commands.
env -i PATH="$PATH" HOME="$HOME" JAVA_HOME="$JAVA_HOME" \
  MORTIS_FULLSTACK_DISPOSABLE=1 MORTIS_FULLSTACK_FIXTURE_USERS=jdbc \
  node frontend/tests/support/fullstack.mjs --check

# Build, install, start, verify both identities/ownership, then clean up.
env -i PATH="$PATH" HOME="$HOME" JAVA_HOME="$JAVA_HOME" \
  MORTIS_FULLSTACK_DISPOSABLE=1 MORTIS_FULLSTACK_FIXTURE_USERS=jdbc \
  node frontend/tests/support/fullstack.mjs --smoke

# Keep this run alive for manual infrastructure inspection. Ctrl-C cleans it up.
env -i PATH="$PATH" HOME="$HOME" JAVA_HOME="$JAVA_HOME" \
  MORTIS_FULLSTACK_DISPOSABLE=1 MORTIS_FULLSTACK_FIXTURE_USERS=jdbc \
  node frontend/tests/support/fullstack.mjs --serve

# Full-stack browser feature and security tests.
env -i PATH="$PATH" HOME="$HOME" JAVA_HOME="$JAVA_HOME" \
  pnpm --dir frontend test:e2e:fullstack
```

`--check` starts nothing and cannot prove Docker's live state. `--smoke` and
`--serve` independently verify that state before using the database. Package
scripts `fullstack:check`, `fullstack:smoke`, and `fullstack:serve` invoke the same
entry point. The Playwright configuration supplies both explicit test opt-ins.
`test:e2e:xai` selects the local xAI-compatible fixture using the same safeguards.

## Isolation and identities

Each run creates a UUID-derived `mortis-fullstack-<id>` container and
`mortis_fullstack_<id>` database. PostgreSQL data is **tmpfs only** (512 MiB);
there is no named, anonymous or existing development volume. Docker publishes
5432 to a dynamically allocated loopback host port. The other defaults are:

| Service           | Loopback port |
| ----------------- | ------------- |
| SSR frontend      | 54174         |
| Backend           | 58089         |
| Fake provider     | 54198         |
| Harness readiness | 54175         |

Override these with `MORTIS_FULLSTACK_FRONTEND_PORT`, `BACKEND_PORT`,
`PROVIDER_PORT`, and `READY_PORT` (each prefixed `MORTIS_FULLSTACK_`). Ports must
be distinct and between 20000 and 65535. Occupied ports cause failure; the harness
does not stop developer services. `MORTIS_FULLSTACK_LLM_PROVIDER=xai` selects xAI.
Unknown test settings and ambient database/provider/runtime override variables
are rejected. Remote Docker TCP/SSH contexts are rejected.

Before each installation command, the harness checks the exact container ID it
created, labels, image, storage/mounts, loopback binding, mapped port, generated
JDBC URL, PostgreSQL major version, database/user identity and run marker. It
requires an initially empty public schema. Installation follows the supported
CLI workflow: prepare → admin bootstrap → backfill → finalize → upgrade-security
→ verify-security. Every command explicitly confirms the generated database.

Account A is bootstrapped using the supported protected-file admin installer.
Account B uses the explicitly approved **test-only JDBC fixture** following
`SecurityIT`, with the production password encoder and MEMBER/ACTIVE status.
There is no supported second-user provisioning API. The fixture source stays
outside production backend sources and runs only after provenance and completed
installation checks. No production authentication behavior is changed.

Credentials are freshly generated. Private temporary directories are mode 0700;
bootstrap files, environment files, logs and `identities.json` are mode 0600.
Sessions and CSRF tokens stay in memory. The identities file contains synthetic
account credentials and A's fixture IDs for future Step 8B setup; do not publish
it. Readiness logs in both accounts through same-origin routes, checks session
rotation and current identity, refreshes CSRF, seeds A's character/conversation,
and confirms B receives 404 for A's export. Backend readiness uses the public
CSRF endpoint; PostgreSQL readiness waits for the final TCP server. No anonymous
private-data endpoint is used for readiness.

## Cleanup, diagnostics and limitations

Normal completion, SIGINT and SIGTERM stop only tracked child processes and
remove only the exact created container after rechecking its ID/labels/mounts.
Cleanup uses `docker rm -f <owned-id>` without `-v`; there are no volume deletion,
prune or Compose cleanup commands. Owned temporary files are removed after marker,
owner and path checks. Cleanup refuses an unknown/mutated resource and exits with
an error rather than deleting it. SIGKILL or a machine crash cannot run cleanup;
do not use broad cleanup commands. Inspect the exact printed run identity before
any manual recovery.

Failures retain private diagnostic logs in a newly created 0700 temporary
`mortis-fullstack-diagnostics-*` directory; raw logs are never printed by the
harness. Do not publish them without checking for private information. Secret
input files and running services still use the normal guarded cleanup.

The fake provider supports incremental deterministic SSE, `[provider-failure]`,
`[stream-failure]`, cancellation via disconnect, and existing delay fixtures.
The infrastructure smoke does not exercise generation, cancellation or the full
security matrix. Legacy full-stack feature specs now use independent authenticated fixtures. This step
preserves production security; only the isolated loopback HTTP backend uses
non-Secure session cookies. Service readiness is bounded; slow image downloads
or builds may need a second run once dependencies are available.

## Phase 2C Step 8B security and feature verification

The full-stack configurations now run all specs in `tests/fullstack`, including
real authenticated feature regressions and security tests. The same commands and
isolation preflight above apply. Run the xAI variant with `test:e2e:xai`.

The fixture installer prepares a bounded pool of independent ADMIN/MEMBER pairs
using the approved JDBC fixture and production password encoder. Each test claims
a fresh pair through an atomic directory creation; retries and worker restarts
cannot reuse claimed identities. Only synthetic test identities are created.
Positive feature setup uses an explicitly authenticated request client; security
tests use the raw browser request context to test absent/invalid CSRF tokens.

The loopback readiness response exposes the private fixture directory path, not
credentials. A random capability stored only in its 0600 manifest authorizes the
harness's test-only session-expiry control. Before changing an expiry timestamp,
the control rechecks container/database provenance and restricts the operation to
a UUID belonging to a synthetic fixture account. It does not add any production
backend endpoint. Production account/session/CSRF rules remain enabled.

The SSR process runs from the frontend directory so the production server can
serve its client assets. The infrastructure test verifies that the login submit
button becomes enabled after hydration and CSRF initialization, in addition to
checking SSR HTML and resource availability.

Coverage includes UI login/logout/refresh, cookie rotation and invalidation,
indirect-resource ownership and ADMIN isolation, all unsafe CSRF methods,
character/conversation CRUD, messages, memory, state, lore, summaries, search,
portraits, exports/imports, generation receipt replay, incremental SSE, Stop,
explicit Retry, provider disconnect, logout and expiry during streaming. Character
PATCH is unsupported: valid CSRF reaches 405, while absent/invalid tokens return 403. Stop 204 proves backend acknowledgement only, not provider computation ending.

### Verification record

Step 8B verified all 32 scenarios with the OpenAI fixture. The xAI run passed 31
scenarios; its export comparison initially failed because separate exports carry
different timestamps. After comparing stable export data, the focused xAI rerun
passed, completing all 32 scenarios. No tests were skipped.

The first real-browser run also found a harness startup defect: SSR HTML loaded
while client assets were unavailable from the temporary working directory. Fixing
the server working directory and checking login interactivity resolved the apparent
CSRF/form failures. No production application or backend security changes were
needed. The existing 272 unit tests, 151 browser regressions and static checks pass. Full-stack runs build
the production frontend and package the backend, and guarded cleanup leaves no
harness-labelled containers.

Limitations: testing uses loopback HTTP, synthetic identities and fake providers;
it does not verify production TLS/Secure-cookie deployment or actual provider
computation cancellation. Expiration is deterministic fixture-driven JDBC expiry
inside the proven disposable database, not a wall-clock session-timeout wait.
