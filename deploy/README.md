# Production Docker foundation

This directory prepares a single-server deployment on an x86-64 Ubuntu 24.04 VPS
with 2 vCPU and 4 GB RAM. It is **not a completed or verified deployment**. Image
builds, container startup, TLS, persistence, and resource measurements are deferred
to isolated verification. The root `compose.yaml` remains development-only.

## Architecture and configuration

Browser → Caddy HTTPS → frontend:3000 → backend:8080 → postgres:5432.
The backend also makes outbound HTTPS requests to the selected AI provider.

- Only Caddy publishes TCP 80/443. There are no host ports for Node, Java, or SQL.
- `proxy` connects Caddy/frontend and allows Caddy certificate issuance.
- `application` connects frontend/backend; `database` connects backend/PostgreSQL
  and the opt-in installer. Both are `internal: true`.
- `provider_egress` gives the backend internet access without publishing a port.
- All resources use the `mortis-ai-production` project namespace. Volumes are
  project-scoped and not external. Never override this with a development project
  name, attach development volumes, or use this configuration for disposable tests.

From the repository root, prepare configuration **without starting anything**:

```sh
umask 077
# Refuse to overwrite an existing configuration.
(set -C; cat deploy/.env.example > deploy/.env) && chmod 600 deploy/.env
```

Edit `deploy/.env` privately. Required values are `DOMAIN`, `FRONTEND_IMAGE`,
`BACKEND_IMAGE`, `DB_NAME`, `DB_USER`, and `DB_PASSWORD`. Use a fresh production
database and production-only credentials. Do not copy local data or secrets.
`DOMAIN` is the owned DNS hostname, with no scheme, path, port, whitespace, or
Caddyfile syntax. No real hostname is provided by this repository.

`LLM_PROVIDER` selects `openai` or `xai`; only its corresponding API key is needed.
Empty provider keys permit non-generation features but generation will fail safely.
Only backend receives these keys. Semantic embeddings remain disabled. Official
provider URLs are inherited from application configuration.

Compose fixes `DB_HOST=postgres`, `DB_PORT=5432`, `APP_HOST=0.0.0.0`,
`BACKEND_API_URL=http://backend:8080`, `SESSION_COOKIE_SECURE=true`, and
`PORTRAIT_STORAGE_DIR=/var/lib/mortis/portraits`. The latter two entries in the
template document fixed values; editing them does not override Compose. Secure,
HttpOnly, SameSite=Lax, cookie path/name, CSRF, and ownership checks stay intact.

Compose reads `.env` for interpolation; neither Dockerfile copies it. Invoke from
this directory with `--env-file .env -f compose.yaml` to avoid accidentally using
the root development configuration. Exported shell variables override `.env`:
use a clean operator shell, with no development DB/provider or `COMPOSE_*` exports.

This foundation injects secrets through runtime environment variables. Docker
administrators can inspect them; ordinary `docker compose config` also renders
them. Do not publish its output or use shell tracing. File-based secret ingestion
must be designed for both normal Spring startup and the standalone installer;
arbitrary `DB_PASSWORD_FILE`/API-key `_FILE` variables are not supported today.

## Images and builds

Use two explicitly selected GHCR references:

- `ghcr.io/<owner>/<frontend-image>:<release-tag>`
- `ghcr.io/<owner>/<backend-image>:<release-tag>`

Choose the owner/image names yourself and use the same reviewed commit/release for
both. Record immutable image digests in production configuration after validation;
do not use `latest`. Caddy/PostgreSQL references are also configurable. Defaults
pin version tags, but tags can move: resolve reviewed digests before release.

The frontend Dockerfile uses Node 24.22.2 and pnpm 10.13.1, installs the frozen
lockfile, builds SSR, and separately installs production dependencies. The runtime
contains both build outputs and runs the existing `pnpm start` script as `node`.
It has no Vite server or development environment file.

The backend Dockerfile uses Temurin Java 25.0.5+8 and Maven Wrapper 3.9.11. It
packages without tests, then copies only the executable JAR into a full JRE image.
The JRE retains ImageIO/java.desktop, TLS certificates, and Linux filesystem support.
Runtime UID/GID 10001 owns the private portrait directory. Java is the direct
entrypoint, so installation arguments and SIGTERM reach the existing application.
Packaging does not connect to PostgreSQL or run Flyway. Release tests must run
separately before publishing images.

Future build commands, from the repository root, after setting the two image
references in your build shell (not by sourcing production secrets):

```sh
docker build --platform linux/amd64 --pull \
  -t "${FRONTEND_IMAGE:?Set the selected frontend release reference}" \
  -f frontend/Dockerfile frontend
docker build --platform linux/amd64 --pull \
  -t "${BACKEND_IMAGE:?Set the selected backend release reference}" \
  -f backend/Dockerfile backend
```

Contexts must be `frontend/` and `backend/`, respectively, so their `.dockerignore`
files apply. They exclude environments, local portraits, backups, keys, artifacts,
tests/screenshots, caches, and Git/IDE metadata. Explicit COPY instructions further
limit inputs. Backend SQL exclusions retain all three Flyway migration directories.
Use `--build-arg NODE_IMAGE=...@sha256:...`, `JDK_IMAGE=...@sha256:...`, and
`JRE_IMAGE=...@sha256:...` for reviewed base-image digests. Never pass secrets as
build arguments. Build outside the 4 GB runtime VPS where practical.

GHCR authentication/publishing, permissions, digest capture, and release automation
are not implemented here. Compose deliberately has no `build:` directives: normal
startup uses selected images, never silently compiles on the server.

## Explicit fresh-database installation

The following are **future operator commands**, not commands executed in Step 2A.
Do not run them until images and isolation checks have passed. PostgreSQL's image
initializes a fresh cluster on its first start; it does not initialize Mortis AI's
application schema. Normal backend startup only validates and refuses an incomplete
installation. Do not start the full stack before installation succeeds.

From `deploy/`, with reviewed `.env` and image access configured:

```sh
docker compose --env-file .env -f compose.yaml pull
docker compose --env-file .env -f compose.yaml --profile maintenance pull installer
docker compose --env-file .env -f compose.yaml up -d --wait postgres
```

Inspect the resolved project/volume identities privately before proceeding. For
existing data, stop writers and verify coordinated backups first. A fresh empty
production volume must be positively identified as empty; the backup acknowledgement
flag is an operator safety gate, not proof of backup creation. Do not reuse the
existing development database or reset a database to make installation pass.

The `installer` service uses the same backend image, has only database connectivity,
no provider secrets or published ports, and no restart policy. Its maintenance
profile excludes it from ordinary startup; its default command is read-only status.
Each explicitly supplied command replaces that default. Set the target below to
the exact `DB_NAME` from configuration; mismatches fail closed:

```sh
INSTALL_TARGET='postgres:5432/REPLACE_WITH_CONFIGURED_DB_NAME'
docker compose --env-file .env -f compose.yaml run --rm --no-deps installer \
  --installation-command=prepare --confirm-database="$INSTALL_TARGET" --acknowledge-backup=true
docker compose --env-file .env -f compose.yaml run --rm --no-deps installer \
  --installation-command=bootstrap --confirm-database="$INSTALL_TARGET" --acknowledge-backup=true
docker compose --env-file .env -f compose.yaml run --rm --no-deps installer \
  --installation-command=backfill --confirm-database="$INSTALL_TARGET" --acknowledge-backup=true
docker compose --env-file .env -f compose.yaml run --rm --no-deps installer \
  --installation-command=finalize --confirm-database="$INSTALL_TARGET" --acknowledge-backup=true
docker compose --env-file .env -f compose.yaml run --rm --no-deps installer \
  --installation-command=upgrade-security --confirm-database="$INSTALL_TARGET" --acknowledge-backup=true
docker compose --env-file .env -f compose.yaml run --rm --no-deps installer \
  --installation-command=verify-security --confirm-database="$INSTALL_TARGET"
docker compose --env-file .env -f compose.yaml run --rm --no-deps installer \
  --installation-command=upgrade-schema --confirm-database="$INSTALL_TARGET" --acknowledge-backup=true
docker compose --env-file .env -f compose.yaml run --rm --no-deps installer \
  --installation-command=verify-schema --confirm-database="$INSTALL_TARGET"
```

Run one command at a time and stop on any failure. Bootstrap requires an interactive
terminal; Compose run normally allocates a TTY. Do not use `-T`, pass passwords on
the command line, or put ADMIN credentials in `.env`. Protected bootstrap-file
automation is deferred; the CLI checks file/directory ownership and permissions.
V12 prepares ownership, V13 seals it, V14 creates JDBC sessions, and V15 adds example
dialogues. Subsequent V15 verification/upgrade does not repeat bootstrap/backfill.
See the [backend installation and recovery guide](../backend/README.md#explicit-installation-and-upgrades).

## HTTPS, startup, and shutdown

Point the owned domain's A record (and AAAA only if IPv6 is configured) at the
server. Allow inbound TCP 80/443 for Caddy's automatic HTTPS and redirects. Caddy
requires outbound certificate/DNS connectivity. Keep SSH restricted separately.
Do not run production behind plain HTTP or change session-cookie security.

After installation verification and Step 2B acceptance:

```sh
# From deploy/. The default profile never runs the installer.
docker compose --env-file .env -f compose.yaml up -d --wait
docker compose --env-file .env -f compose.yaml ps
# Maintenance: stops writers first, preserving volumes and containers.
docker compose --env-file .env -f compose.yaml stop caddy frontend backend
docker compose --env-file .env -f compose.yaml stop postgres
```

Never use `down -v`, volume prune, or development cleanup commands on production.
Updating images is not a schema rollback strategy. A migration release needs a
maintenance window, backup verification, explicit installer execution, and acceptance
checks before traffic is restored. Use one backend replica: generation coordination
and login limiting are process-local.

Caddy preserves separate Set-Cookie headers and proxies only to the frontend.
SSE is flushed by its `text/event-stream` content type; no response buffering,
compression, automatic retries, or short proxy response deadline is added. Avoid
`flush_interval -1`, which changes cancellation on client disconnect. Stop 204
acknowledges handling, not proof that provider computation or billing stopped.
The global 6 MiB request limit matches the backend multipart envelope; test upload
and import boundaries through HTTPS. No Caddy access log is enabled by this file.

Health checks have deliberately limited meaning:

- PostgreSQL: `pg_isready`, not application schema validation.
- Backend: TCP listener liveness, after startup's installation/schema checks; not
  ongoing DB readiness, provider readiness, or a login test.
- Frontend: GET `/login` must return 200; its SSR loader creates no session. Browser
  JavaScript is not executed by this probe. It does not prove backend availability.
- Caddy: no custom health probe yet; process exit/restart and later external HTTPS
  monitoring are separate from application readiness.

Compose health gates startup, not ongoing dependency supervision, and an unhealthy
container is not automatically restarted solely because it is unhealthy. JVM grace
is 30 seconds per shutdown phase; Compose allows 60 seconds. Node gets an init
process and a 60-second stop grace. Active generation may be cancelled on restart;
do not assume uninterrupted responses or automatically replay paid requests.

## Storage, resources, and backups

| Volume          | Container path              | Purpose                                        |
| --------------- | --------------------------- | ---------------------------------------------- |
| `postgres_data` | `/var/lib/postgresql/data`  | All database content, Flyway and JDBC sessions |
| `portraits`     | `/var/lib/mortis/portraits` | Private PNG files; backend UID/GID 10001       |
| `caddy_data`    | `/data`                     | Certificates, account keys, certificate state  |
| `caddy_config`  | `/config`                   | Caddy configuration state                      |

Names are prefixed by `mortis-ai-production`; no host data directory or existing
volume is mounted. The image seeds an empty portrait volume with the correct
ownership. Verify this and secure directory operations in isolation; never fix
permissions by making private storage world-writable. Frontend has no persistent
data. Node/Java root filesystems are read-only, with writable bounded `/tmp` tmpfs.

| Service                     | Initial memory limit | Runtime setting                                                         |
| --------------------------- | -------------------- | ----------------------------------------------------------------------- |
| Backend                     | 1536 MiB             | `-Xms256m -Xmx768m`; Hikari maximum 5/minimum 2                         |
| Frontend                    | 512 MiB              | `--max-old-space-size=256`                                              |
| PostgreSQL                  | 768 MiB              | 128 MB shared buffers, 4 MB work_mem, 64 MB maintenance, 30 connections |
| Caddy                       | 128 MiB              | Default runtime                                                         |
| Installer, maintenance only | 768 MiB              | `-Xms128m -Xmx512m`                                                     |

These are unmeasured planning estimates. Ordinary services total 2944 MiB, leaving
roughly 1 GiB for Ubuntu/Docker/cache on the specified VPS. Run installer maintenance
with application services stopped. Backend `/tmp` is capped at 384 MiB; tmpfs is
charged against container RAM, and four exports can consume 256 MiB. Measure JVM
native memory, image decoding, Node RSS, database query concurrency, and SSE load
before release; heap limits are not process-memory limits. Logs use the Docker
local driver with three 10 MB files per container.

PostgreSQL and portrait backups must be coordinated with writers stopped. Encrypt
and copy them off-server, protect Caddy state/configuration and operator secrets,
define retention and alerts, and verify restoration into an isolated empty target.
Session tables contain sensitive data. A local volume or VPS snapshot alone is not
an off-server backup. Automation and restore drills are planned, not implemented.
See [backup/recovery responsibilities](../backend/README.md#coordinated-backup-and-restore).

## Validation status and Step 2B

Step 2A permits only static validation. Use `docker compose config --quiet` with
safe placeholders and `--env-file /dev/null`, not real secrets, when inspecting
this foundation. A local Caddy binary can run `caddy adapt --validate` with a dummy
validation-only domain; do not run a container just to validate this step.

Before any real deployment, Step 2B must:

1. Build linux/amd64 images and pin reviewed base/runtime digests; verify runtime
   dependencies, non-root permissions, CA/ImageIO support, and signal delivery.
2. Add a separately guarded disposable Compose harness: unique project identities,
   tmpfs-only SQL, no development volumes/secrets, and cleanup restricted to owned
   resources. Do not weaken the existing full-stack harness preflight checks.
3. Exercise the interactive installer, V15, persistence across recreation, local
   HTTPS/Secure-cookie rotation/logout, ownership, uploads/imports, and SSE/Stop/
   Retry/disconnects using fake providers. HTTP fake URLs must remain loopback to
   the backend (for example a test-only shared network namespace).
4. Resolve proxy trust/client-IP policy and logging redaction. The current Node
   server does not enable proxy trust, the BFF drops client-IP forwarding, and Java
   ignores forwarded headers: login IP limits are shared across users behind Node.
   Keep CSRF and Secure cookies; do not trust arbitrary forwarded headers.
5. Decide proper internal readiness endpoints, least-privilege database roles,
   secret-file ingestion, security headers, and monitoring. This foundation still
   shares the PostgreSQL bootstrap role with the application; the default Node
   server logs URLs, and backend exceptions may include sensitive details.
6. Measure peak memory/startup under these limits, validate shutdown/recovery, and
   run existing unit/browser/security suites before approving release.

Public production use also requires the planned encrypted off-server backup and
restore workflow. No GHCR pushes, new CI workflows, DNS changes, or deployment are
part of Step 2A.
