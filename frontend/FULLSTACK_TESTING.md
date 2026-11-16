# Isolated full-stack infrastructure (Phase 2C Step 8A)

This harness runs the actual PostgreSQL 17/pgvector, Spring Boot and React Router
SSR application, plus a deterministic local OpenAI/xAI-compatible provider. It
never loads development `.env` files, invokes Docker Compose, reuses database
volumes, or calls paid providers. Step 8B's full security E2E suite is not enabled.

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

# One browser infrastructure readiness test; NOT the full security E2E suite.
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
security matrix. Legacy full-stack feature specs still require authenticated
fixtures in Step 8B and are intentionally excluded by `testMatch`. This step
preserves production security; only the isolated loopback HTTP backend uses
non-Secure session cookies. Service readiness is bounded; slow image downloads
or builds may need a second run once dependencies are available.
