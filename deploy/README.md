# Production Docker foundation

This directory prepares a single-server deployment on an x86-64 Ubuntu 24.04 VPS
with 2 vCPU and 4 GB RAM. Production images and isolated container startup have
been verified locally, including isolated HTTPS, authentication and SSE; this is
**not a completed production deployment**. Native production capacity and release
acceptance still require verification.
The root `compose.yaml` remains development-only.

For digest-pinned application-only updates on the existing V19 VPS, see the [operator release procedure](PRODUCTION_UPDATE.md).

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

The production image repositories are:

- `ghcr.io/azuneko1110/mortis-ai-frontend`
- `ghcr.io/azuneko1110/mortis-ai-backend`

Use the same successful publishing run for both images. Record immutable image
digests in production configuration after validation;
do not use `latest`. Caddy/PostgreSQL references are also configurable. Defaults
pin version tags, but tags can move: resolve reviewed digests before release.

The frontend Dockerfile uses Node 24.22.2 and pnpm 10.13.1, installs the frozen
lockfile, builds SSR, and separately installs production dependencies. The runtime
contains both build outputs and runs the existing `pnpm start` script as `node`.
It has no Vite server or development environment file.
Build tools run on Docker's `BUILDPLATFORM`, avoiding native-tool crashes under
AMD64 emulation on ARM hosts. Only portable SSR/client output crosses that boundary;
production dependencies are installed separately for the target architecture.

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

Compose deliberately has no `build:` directives: normal startup uses selected
images, never silently compiles on the server.

## Manually publish production images to GHCR

The [Publish production images workflow](../.github/workflows/publish-images.yml)
runs only through `workflow_dispatch`. It refuses any repository other than
`azuneko1110/mortis-ai` or any ref other than `refs/heads/main`. It does not run on
pushes, pull requests, or tags, and it never connects to or deploys a server.

Before the first run:

1. Review and merge the workflow into `main` through the normal approval process.
2. In repository **Settings → Actions → General**, ensure Actions are enabled and
   policy permits the pinned official `actions/*` and `docker/*` actions. The
   workflow requests `contents: read` and job-scoped `packages: write`; all other
   GITHUB_TOKEN permissions are unspecified/disabled. No PAT, production environment
   secrets, SSH credentials, or approval to create pull requests is needed.
3. If either package already exists, grant `azuneko1110/mortis-ai` write access under
   the package's **Manage Actions access** settings. Repository association alone
   may not grant access to an independently created package.
4. Confirm **Build and test** and **Backend build and test** succeeded for the exact
   `main` commit you intend to publish. This workflow builds images; it does not
   replace those checks or automatically gate on their results. The backend image
   build deliberately skips tests. Branch protection should require both CI checks.

In GitHub, open **Actions → Publish production images → Run workflow**, select
**main**, and start the run only when ready to publish. The equivalent command is:

```sh
# Publishing command for a later, explicitly approved release; do not run for validation.
gh workflow run publish-images.yml --repo azuneko1110/mortis-ai --ref main
```

Checkout uses the dispatch event's exact commit SHA, even if `main` subsequently
advances. Actions are pinned to full action commit SHAs with release-version
comments; update those pins deliberately when upgrading.

Both existing Dockerfiles build on a native AMD64 Ubuntu runner, with contexts
`./frontend` and `./backend` and platform `linux/amd64`. Both non-publishing builds
must pass before GHCR login and push. Component-specific GitHub Actions caches and
the same Buildx builder reuse layers. GHCR authentication uses the built-in
`GITHUB_TOKEN`; no token, provider key, database password, runtime `.env`, or secret
build argument is passed into a Dockerfile. Checkout credentials are not persisted.
Existing `.dockerignore` rules and explicit COPY instructions remain in force.
Build provenance uses minimal mode; secrets must never be committed into source.

### Tags, digests, and complete releases

Each image receives two tags:

- `sha-<full-40-character-commit-SHA>` identifies the source revision.
- `sha-<full-SHA>-run-<run-id>-<attempt>` distinguishes each publishing attempt.

There is no `latest` tag and no free-form version input. GHCR tags are mutable:
rerunning the same commit can move its SHA tag, and changing base images can change
image bytes. The run-specific tag preserves a convenient lookup for that attempt;
**only the captured digest is the immutable deployment reference**.

Publishing runs are serialized and an active run is not cancelled by a newer one.
GHCR cannot atomically push two packages. A push failure or cancellation can leave
one image published; that is an **incomplete release**, even if its image tag exists.
Do not deploy from a failed/cancelled run. Rerun the workflow after correcting the
problem and use both digests from the same successful attempt.

After both pushes return valid SHA256 digests, the workflow uploads the
`images-<SHA>-<run-id>-<attempt>` artifact and writes **Complete image pair** to the
run summary. The artifact contains `release.json`, `images.env`, and `summary.md`,
recording the source commit, run URL, and both digest-pinned references. It contains
no runtime secrets. Require the overall run to succeed, not merely an individual
build/push step. Artifacts are retained for 90 days; preserve the release record
with your reviewed deployment configuration before it expires.

Find published versions in the repository's **Packages** sidebar or the account's
[frontend package](https://github.com/users/azuneko1110/packages/container/package/mortis-ai-frontend)
and [backend package](https://github.com/users/azuneko1110/packages/container/package/mortis-ai-backend).
The successful run summary/artifact is the preferred digest source. To independently
inspect a particular run-specific tag, after authenticating if private:

```sh
docker buildx imagetools inspect 'ghcr.io/azuneko1110/mortis-ai-frontend:sha-<SHA>-run-<RUN_ID>-<ATTEMPT>'
docker buildx imagetools inspect 'ghcr.io/azuneko1110/mortis-ai-backend:sha-<SHA>-run-<RUN_ID>-<ATTEMPT>'
```

Use the top-level `Digest:` value (the image index may also contain provenance),
not an arbitrary child manifest digest. Compare it with the run's captured output.
Privately edit only the two image entries in `deploy/.env`, replacing placeholders
with the full values from **one successful run**:

```dotenv
FRONTEND_IMAGE=ghcr.io/azuneko1110/mortis-ai-frontend@sha256:<frontend-64-hex-digest>
BACKEND_IMAGE=ghcr.io/azuneko1110/mortis-ai-backend@sha256:<backend-64-hex-digest>
```

The installer uses the same `BACKEND_IMAGE`. Do not replace your whole runtime
`.env` with `images.env`; the latter intentionally contains only image references.
Publishing and selecting digests do not run migrations or deploy the application.

### Package visibility and pull access

New GHCR packages are private by default. Review visibility separately for each
package; making the GitHub repository public does not automatically make its
packages public. Public container packages support anonymous pulls. For private
packages, the later operator/server needs a separate read credential, typically a
PAT (classic) restricted to `read:packages` and permitted package access; authorize
SSO if the owning organization requires it. This is for **pulling**, not publishing
from Actions. See [GitHub's GHCR authentication and access guidance](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).

Load that read credential through your approved secret-handling process, then use
stdin rather than putting a token in command arguments or shell history:

```sh
printf '%s' "$GHCR_READ_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin
unset GHCR_READ_TOKEN
```

Use a credential helper where available and protect Docker's credential store.
Do not add this pull credential to Docker build arguments or commit it to `.env`.
The workflow itself requires only the repository's built-in `GITHUB_TOKEN`.

## Explicit fresh-database installation

The following are **production operator commands**. Local verification uses a
different disposable project and tmpfs database, never these production volumes.
Do not run them without reviewing the target and backups. PostgreSQL's image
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

Run one command at a time and stop on any failure. Use interactive bootstrap for
this manual production procedure. Compose run normally allocates a TTY. Do not use `-T`, pass passwords
on the command line, or put ADMIN credentials in `.env`. The installer also supports a
protected bootstrap file. It checks file and directory ownership and permissions.
The disposable verification harness supplies its own file.

V12 prepares ownership, V13 seals it, V14 creates JDBC sessions, V15 adds example
dialogues, V16 adds character event progress and reset epochs, V17 adds stable
choice receipts, V18 adds deterministic progression, and V19 adds invitations.
Subsequent application-schema verification/upgrade does not repeat bootstrap/backfill.
See the [backend installation and recovery guide](../backend/README.md#explicit-installation-and-upgrades).

## HTTPS, startup, and shutdown

Point the owned domain's A record (and AAAA only if IPv6 is configured) at the
server. Allow inbound TCP 80/443 for Caddy's automatic HTTPS and redirects. Caddy
requires outbound certificate/DNS connectivity. Keep SSH restricted separately.
Do not run production behind plain HTTP or change session-cookie security.

After installation verification and HTTPS/security acceptance:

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
- Frontend: loopback GET `/healthz` returns 204 without creating a session. It
  proves process liveness only; the HTTPS suite separately verifies SSR and backend
  connectivity. Application requests require the trusted Caddy peer.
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

The [production backup and recovery runbook](backup/README.md) provides an online
PostgreSQL logical dump, portrait/configuration collection, encrypted off-server
Restic snapshots, a daily systemd timer and an isolated restore drill limited to V1–V15.
V19 recovery remains unverified by that drill. Installation
and the first production backup remain manual operator actions. Restic runs as
`deploy`; a fixed root collector handles Docker/private volume access without Docker
group membership. Retention is non-destructive until backup/restore approval.

Online SQL and portrait copies are not one atomic checkpoint: concurrent portrait
replacement/deletion can leave missing images. For a strict rollback checkpoint,
coordinate backups with writers stopped using the
[backend procedure](../backend/README.md#coordinated-backup-and-restore).
Session tables and runtime configuration contain secrets; a local volume or VPS
snapshot alone is not an off-server backup. Keep recovery credentials independently.

## Isolated image verification

Step 2B built both production Dockerfiles for `linux/amd64` on an ARM64 Docker
Desktop host. Frontend build tooling initially exited with `Illegal instruction`
under emulation; building portable assets on `BUILDPLATFORM` resolved it without
changing the AMD64 runtime or target-specific production dependency installation.
Native AMD64 verification is still needed before release.

The disposable verification used unique project/container names, random test
credentials, PostgreSQL tmpfs storage, and separate portrait/Caddy volumes. All
test networks were internal, no ports were published, provider keys were empty,
and restart policies were disabled for the test. Production limits and Secure
cookies were retained. Container identities, database targets, mounts and ownership
labels were checked before installation and cleanup. Production Compose was not
started, and the development database was never queried.

Observations from the V16 image verification:

- Normal startup refuses an empty database without creating application tables.
- The real CLI completes prepare/bootstrap/backfill/finalize/security/schema
  installation through V16, using a private bootstrap file owned by UID 10001.
  Installation is COMPLETE, with one disposable ACTIVE ADMIN and JDBC session tables.
- Backend/frontend health checks pass without creating sessions. Migration history
  is unchanged by normal startup and backend recreation.
- Internal SSR, static JS/CSS, favicon, anonymous access rejection, and CSRF
  Set-Cookie propagation work with Secure, HttpOnly and SameSite=Lax intact.
- Application processes run non-root, bounded temporary storage is writable, and
  portrait storage persists across container recreation. ImageIO PNG read/write,
  SecureDirectoryStream and CA trust-store loading work in the runtime JRE.
- The production Caddyfile validates, and its disposable state mounts are correct.
  This does not test certificate issuance or live HTTPS proxying.
- Dockerfile static checks report no warnings. Compose configuration, Markdown
  formatting, documentation links and Git whitespace checks pass.

These image verification results predate V17; repeat the image checks against the
selected release image and its required schema before release. The current backend
requires V19.

Build output includes existing React Router future-flag/Vite deprecation notices
and Java/Maven deprecated-API warnings. These did not prevent either image build.
No dependency upgrades or application/security changes were made for these notices.

Local AMD64 image sizes were 321.2 MiB (frontend) and 360.3 MiB (backend). After
30 seconds without test traffic, with normal health probes still enabled:

| Service    | Idle memory | Observed cgroup peak | CPU snapshot | Limit    |
| ---------- | ----------- | -------------------- | ------------ | -------- |
| Backend    | 519.3 MiB   | 591.2 MiB            | 1.02%        | 1536 MiB |
| Frontend   | 205.1 MiB   | 278.7 MiB            | 0.01%        | 512 MiB  |
| PostgreSQL | 116.5 MiB   | 131.6 MiB            | 0.09%        | 768 MiB  |

The JVM process RSS was about 539 MiB, with a configured 768 MiB maximum heap;
RSS and container accounting are different measures. Peaks include startup and
smoke probes (including a short additional ImageIO JVM), not sustained load.
No cgroup OOM events occurred. The host had 10 CPUs and about 7.7 GiB available to
Docker and used ARM64 emulation for AMD64 runtimes; these measurements do not
validate CPX22 capacity. Caddy was validated but did not serve HTTPS traffic.
Disposable containers, tmpfs data, volumes and networks were removed after each
run. Local application image tags/build caches were retained; nothing was pushed.

For any repeat run, derive a separate configuration from production Compose with
a fresh project name, replace SQL storage with tmpfs, remove all published ports,
and verify actual container mounts before starting the installer. Never reuse
production/development volumes or pass real provider credentials. Only remove
resources whose run/project labels and identities match that run; never prune.
Use `docker compose config --quiet` with safe placeholders and `--env-file /dev/null`
for static checks. Do not print a rendered configuration containing secrets.

## Isolated HTTPS verification

The [HTTPS harness](tests/https.py) runs the existing full-stack suite against
production images through Caddy. It does not read `.env`, use the development
Compose project, publish private service ports, or call paid providers. It requires
Docker Compose, Python 3.9+, OpenSSL, Java 25 tools, Node 24, installed frontend
dependencies, and Playwright Chromium. Build the application images first.

From the repository root, using local image tags:

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s deploy/tests -v
python3 deploy/tests/https.py \
  --frontend-image mortis-step2d-frontend:verify \
  --backend-image mortis-step2d-backend:verify --provider openai
python3 deploy/tests/https.py \
  --frontend-image mortis-step2d-frontend:verify \
  --backend-image mortis-step2d-backend:verify --provider xai
```

Run these sequentially. Each uses a fresh `mortis-https-<UUID>` project, random
credentials, tmpfs-only SQL, isolated named volumes, and the selected backend image’s
installer. The harness invokes `upgrade-schema` and `verify-schema`. The image
determines the schema target. Its historical V15 status label does not identify
the version installed.
The existing test-only JDBC fixture provides independent ADMIN/MEMBER pairs after
checking the database name, run marker and completed installation. Every live
container target/mount and cleanup target is checked against run/project labels
and the pre-existing Docker inventory. SIGINT/SIGTERM trigger guarded cleanup.
HTTPS fixture logins are paced below the unchanged shared-IP 30/minute limit;
rejected logins and mutations are never automatically replayed.
For a focused reproduction, append `--grep 'test title regex'`; the report records
that selection. A focused pass does not replace a passing full-suite run.

Only Caddy publishes two random loopback ports. A Caddy-only ingress bridge enables
Docker port publishing; all application/provider/database networks are internal.
The fake provider shares the backend network namespace, keeping provider URLs on
`127.0.0.1`. The test enables optional semantic memory with three-dimensional fake
embeddings, shortens provider deadlines to 20 seconds, and keeps production memory
limits, Secure cookies, HttpOnly, SameSite and CSRF. Automatic container restarts
are disabled for deterministic tests; explicit restart/recovery checks run afterward.

The run creates a two-day CA/server certificate for `localhost`, validates the
hostname/chain, and serves the chain through Caddy without ACME or public DNS.
Node API requests trust only the additional run CA through `NODE_EXTRA_CA_CERTS`.
Chromium uses a run-specific CA
[SPKI allowlist](https://chromium.googlesource.com/chromium/src/+/HEAD/services/network/ignore_errors_cert_verifier.h).
Global certificate-error bypass is disabled, and a browser without that pin must
reject the certificate. No OS trust store is modified. Certificate keys and test
identity/configuration files are deleted during cleanup; private diagnostic reports
remain in the printed mode-0700 temporary directory. Review before sharing.

The generated test Caddyfile retains the production frontend reverse proxy and
adds loopback-only `/__verify/backend/*` and `/__verify/provider*` inspection paths.
They let API tests exercise real backend ownership and count fake-provider calls;
application browser workflows still use the BFF. These inspection paths and their
extra network attachment never appear in production Compose/Caddy configuration.
A separate loopback control server requires a generated fixture key for session
expiry and resource sampling. Traces, screenshots and videos are disabled.

The suite preserves failing assertions rather than bypassing security. Production
compatibility coverage includes real state/memory/lore/summary/portrait forms,
foreign-Origin rejection with valid CSRF, timezone-independent hydration followed
by browser-local timestamps, deadline classification, and streaming cleanup.

### Frontend reverse-proxy boundary

`pnpm start` uses `frontend/server/index.mjs` and the official React Router Express
adapter. The stock `react-router-serve` launcher cannot configure restricted proxy
trust. Compose derives `PUBLIC_ORIGIN=https://${DOMAIN}` and publishes no frontend
port. Never expose port 3000 or attach untrusted containers to its networks.

For application traffic, the server resolves the fixed Docker service name `caddy`
and accepts only its exact peer addresses, including mapped IPv4 normalization.
DNS failure returns 503; other peers return 403. Caddy controls that service identity
and discards untrusted client forwarding headers. This boundary assumes the Docker
host and network administrator are trusted; it is not protection against a compromised
Docker daemon or Caddy container.

Host, X-Forwarded-Host and X-Forwarded-Proto must match the configured canonical HTTPS
origin. Only that immediate peer is trusted by Express. Client IP forwarding is
removed, and the browser's Origin is preserved for React Router's own validation.
Spring CSRF, Secure cookies and ownership checks remain enabled. Loopback `/healthz`
is the only production exception. Without PUBLIC_ORIGIN, the launcher permits only
loopback binding/peers and ignores forwarded headers, for direct local HTTP tests.
No request URLs/headers are logged by the launcher, and SSE is not compressed.

Generation termination claims its winning reason before invoking cancellation hooks,
without holding the session monitor across those hooks. Final persistence and terminal
selection share the session monitor; a late Stop cannot relabel completed work.
Backend unit tests force reentrant/concurrent cancellation and verify publication
before cancellation can close the emitter. Character Save and shared unsafe router
forms wait for CSRF readiness; existing English/Chinese
initialization feedback remains visible, with no automatic unsafe retry.

## Remaining release verification

1. Pin reviewed base/runtime digests and verify on native AMD64 with the target
   2-vCPU/4-GB budget, including sustained load and graceful shutdown. Local idle
   samples under emulation do not establish production capacity.
2. Require complete OpenAI and xAI HTTPS suite passes for release images, including
   the compatibility regressions above. Retain all isolation preflight checks.
3. Decide a client-IP/rate-limit policy and backend logging redaction. The frontend
   deliberately drops client-IP forwarding and Java ignores forwarded headers:
   login IP limits remain shared across users behind Node. Do not introduce broad
   proxy trust or weaken CSRF/Secure cookies to change that policy.
4. Decide proper internal readiness endpoints, least-privilege database roles,
   secret-file ingestion, security headers, and monitoring. This foundation still
   shares the PostgreSQL bootstrap role with the application; backend exceptions
   may include sensitive details.
5. Validate shutdown/recovery and run existing unit/browser/security suites before
   approving release. Interactive operator bootstrap also needs a terminal-based
   acceptance check; the automated run used the supported protected-file input.

Production operations also require installing and accepting the encrypted off-server
[backup and restore workflow](backup/README.md). Local verification never pushes
images, changes DNS, or deploys.
Image publishing is a separate manual workflow described above.
