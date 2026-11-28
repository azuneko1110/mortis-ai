# First production preflight on the deployed V19 release

This is the manual no-op rehearsal for the operator. **Obtain explicit approval before the first SSH connection, tool transfer or verifier run.** The production hostname, baseline, sudo ticket, live containers and database still need to be checked on the VPS. Stop on any mismatch and preserve the observed state for review.

## What the tool does

This procedure checks the original V19 image pair. For subsequent application releases, follow the [routine manual update procedure](PRODUCTION_UPDATE.md).

| Step                   | Evidence or side effect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Select                 | One of `--manifest PATH` or `--rollback RECORD_ID` is required. Ordinary manifest preflight supports `--only backend/frontend`. For this rehearsal use only `--manifest PATH --expect-noop`. That guard requires both running revisions and digests to equal the manifest before the HTTPS, SQL and one-off installer checks.                                                                                                                                                                                                                                                            |
| Authenticate input     | Bounded regular JSON file, no symlink or duplicate keys, exact paired fields, full lowercase commit and GHCR digest refs, canonical run/attempt URL. The tool checks syntax and local OCI evidence. The operator authenticates the publisher artifact separately.                                                                                                                                                                                                                                                                                                                        |
| Inspect target         | Exact deploy account, hostname, project, deployment directory, Compose and Caddyfile hashes, and operator-owned single-link 0600 .env. A non-blocking flock on the existing directory serializes tool invocations. The process renders the full Compose model and inspects the four service containers in memory. It checks runtime settings, health, image IDs, local OCI source/revision, Linux AMD64, all four named volumes, existing project networks and the database network peers.                                                                                               |
| Use Docker             | Absolute sudo and Docker paths, noninteractive sudo with root HOME, local rootful Unix socket, fixed project, explicit env file and Compose file. Child environment is limited to PATH, HOME and LANG. Compose/Docker control assignments in .env stop the run. Missing images, config drift or expired sudo fail closed. No pull, build, up or restart is part of preflight.                                                                                                                                                                                                            |
| Check HTTPS            | A cookie-free GET of /login via local Caddy uses TLS verification, loopback resolution for mortisai.app and an exact HTTP 200 requirement. This exercises the frontend login route. Public DNS, external routing, authenticated sessions and model providers are outside this probe.                                                                                                                                                                                                                                                                                                     |
| Verify schema          | A psql process in the running postgres container uses read-only transactions and checks PG17, mortis_ai_production/public, COMPLETE and ordered successful SQL history V1–V19. The verifier runs the exact cached backend using the maintenance profile, an explicit image-only override, --no-deps, --pull never, --rm, a fixed reserved container name and no published ports. It attaches to the existing internal database network with a read-only root filesystem and temporary /tmp.                                                                                              |
| Check the baseline JAR | Only the supplied backend digest **and** commit select legacy verify-schema. Its audited command executes Flyway validation, ownership checks and SELECTs. It never selects migrate or starts the application. Unlike the later verify-release-schema implementation, that JAR does not force its JDBC connections read-only. The verification uses the existing production DB role. Global absence of concurrent writes cannot be established on a serving database. If DB-enforced read-only JDBC is mandatory, stop before the one-off.                                               |
| Finish                 | Re-render configuration and recheck service IDs, start times, restart counts, OCI refs, environment and health. A matching pair uses the active env file for both renders, writes no staging copy and creates no journal. A normal preflight for a **changed** pair briefly creates a private .env.release-* and unlinks it on ordinary exit.                                                                                                                                                                                                                                            |
| Failure                | Errors return nonzero. Child output and expanded configuration stay out of operator output. A verifier creates Docker metadata, a network endpoint, process and temporary logging/storage; PostgreSQL and host telemetry can advance. Compose requests automatic removal on exit and the tool checks for the reserved name, including after exceptions. A daemon outage, signal or still-running child can prevent cleanup or its verification. Inspect the name after failure, including after SSH loss. No automated cleanup of unrelated containers or recovery action is authorized. |

## Mac workstation prerequisites

Open Terminal in the repository root and run `/bin/bash`. Keep this interactive Bash session open through steps 1 and 2. Check the available commands and Mac architecture locally:

```bash
uname -m
for cmd in git mktemp gh jq ssh scp shasum unzip cmp cut; do
  command -v "$cmd" || printf 'Missing: %s\n' "$cmd"
done
```

If `gh` or `jq` is missing, use the official prebuilt download. Choose **arm64** for Apple silicon or **amd64** for an Intel Mac (`x86_64`). For each download, run `shasum -a 256` on the downloaded file and compare the complete digest with the checksum for that exact asset on the official release. Stop on a mismatch.

- **GitHub CLI:** Download the macOS archive for your architecture. Extract the verified archive and, from the extracted directory containing `bin/gh`, run `mkdir -p "$HOME/.local/bin" && install -m 0755 bin/gh "$HOME/.local/bin/gh"`. [Official GitHub CLI releases](https://github.com/cli/cli/releases/latest)
- **jq:** Download the standalone macOS executable. From Downloads, run `mkdir -p "$HOME/.local/bin" && install -m 0755 jq-macos-arm64 "$HOME/.local/bin/jq"`, substituting `jq-macos-amd64` on Intel. [Official jq downloads and checksums](https://jqlang.org/download/)

If you installed either tool there, run `export PATH="$HOME/.local/bin:$PATH"` in this shell. Confirm both tools start, then use a GitHub account with read access to the private repository and its Actions runs and artifacts. The browser login uses HTTPS and is independent of the VPS key. [GitHub CLI authentication](https://cli.github.com/manual/gh_auth_login)

```bash
set -euo pipefail
gh --version
jq --version
gh auth status --hostname github.com >/dev/null 2>&1 ||
  gh auth login --hostname github.com --git-protocol https --web
test "$(gh api --hostname github.com repos/azuneko1110/mortis-ai --jq .full_name)" = azuneko1110/mortis-ai
```

## 1. Authenticate the baseline on the workstation

Use Bash in the repository root. `rev` identifies the published application images. `tool_rev` identifies the script reviewed for this check. The current checkout has a different script. Extract the reviewed bytes from local Git history into a private temporary directory and check their historical SHA-256 before transfer. Step 2 installs and verifies that copy on the VPS.

The retained archive and extracted manifest matched each other locally. The GitHub checks below authenticate their publisher and tie both image references to the selected run.

```bash
set -euo pipefail
repo=azuneko1110/mortis-ai
rev=a8e2c45efbe625aab63a58871e7ba15f8ee51e64
run=44676256738
attempt=1
artifact="images-$rev-$run-$attempt"
archive="$HOME/Downloads/$artifact.zip"
manifest="$HOME/Downloads/$artifact/release.json"
manifest_sha=388d86394b25c4311178f762e302ab7a81b1e8cbed70075a7327ce94dc79d71f
tool_rev=c07efeea0f6eacba1f1dfc23217345acfa92ffd1
tool_dir=$(mktemp -d "${TMPDIR:-/tmp}/mortis-preflight.XXXXXXXX")
tool="$tool_dir/deploy-release.py"
git show "${tool_rev}:deploy/scripts/deploy-release.py" > "$tool"
tool_sha=2c87b7f99142917bce50bcb66a5f6687b4304383a65063c0d81378a1aa41c16f
test "$(shasum -a 256 "$tool" | cut -d' ' -f1)" = "$tool_sha"
test "$(shasum -a 256 "$manifest" | cut -d' ' -f1)" = "$manifest_sha"
unzip -p "$archive" release.json | cmp - "$manifest"

gh api --hostname github.com "repos/$repo/actions/runs/$run/attempts/$attempt" |
  jq -e --arg rev "$rev" --arg repo "$repo" '
    .path == ".github/workflows/publish-images.yml" and .event == "workflow_dispatch"
    and .head_repository.full_name == $repo and .head_branch == "main" and .head_sha == $rev
    and .run_attempt == 1 and .status == "completed" and .conclusion == "success"' >/dev/null
archive_sha=$(shasum -a 256 "$archive" | cut -d' ' -f1)
gh api --hostname github.com "repos/$repo/actions/runs/$run/artifacts?per_page=100" |
  jq -e --arg name "$artifact" --arg digest "sha256:$archive_sha" '
    [.artifacts[] | select(.name == $name)] |
    length == 1 and .[0].expired == false and .[0].digest == $digest' >/dev/null
for workflow in backend-ci.yaml ci.yaml; do
  gh api --hostname github.com "repos/$repo/actions/workflows/$workflow/runs?branch=main&head_sha=$rev&event=push&per_page=100" |
    jq -e --arg rev "$rev" --arg repo "$repo" '
      [.workflow_runs[] | select(.head_sha == $rev and .head_repository.full_name == $repo)]
      | max_by(.run_number) | .status == "completed" and .conclusion == "success"' >/dev/null
done
jq -e --arg rev "$rev" --arg url "https://github.com/$repo/actions/runs/$run/attempts/$attempt" '
  .commit == $rev and .run == $url and .images == {
  "BACKEND":"ghcr.io/azuneko1110/mortis-ai-backend@sha256:f014f60300f2ec136f2c6c173405d6608cb78e79157761ad1fa7a23770465871",
  "FRONTEND":"ghcr.io/azuneko1110/mortis-ai-frontend@sha256:536f63788162b549dc2b32530d53ac44ac479b43713326f6a63385b11a518c70"}' "$manifest" >/dev/null
```

If authenticated Actions metadata, artifact digest or CI evidence is unavailable, resolve provenance before transferring anything. A successful local JSON check alone is insufficient.

## 2. Install the reviewed files after approval

Continue in the same workstation shell. This creates one new, private, content-versioned directory in the existing deploy account's home. Only the script and verified JSON are transferred. No repository checkout, root installation, executable in the active Compose directory, Docker credentials, .env or replacement Compose file is required. SSH uses the existing workstation identity and known host keys.

```bash
key="$HOME/.ssh/mortis_hetzner_ed25519"
test -t 0 && test -r "$key" || { echo 'Use Mac Terminal with the existing readable VPS key.' >&2; exit 1; }
ssh_opts=(-o BatchMode=no -o IdentitiesOnly=yes -o IdentityAgent=none
          -o PreferredAuthentications=publickey -o StrictHostKeyChecking=yes
          -o ForwardAgent=no -i "$key")
vps="deploy@${MORTIS_PRODUCTION_HOST:?Set MORTIS_PRODUCTION_HOST to the production server address}"
bundle="mortis-preflight-$tool_sha"
ssh "${ssh_opts[@]}" "$vps" \
  "set -eu; test \"\$(id -un)\" = deploy; test \"\$(hostname)\" = mortis-ai-prod-01; umask 077; mkdir -- '$bundle'"
scp "${ssh_opts[@]}" "$tool" "$manifest" "$vps:$bundle/"
ssh "${ssh_opts[@]}" "$vps" \
  "set -eu; cd '$bundle'; chmod 0400 deploy-release.py release.json; printf '%s  %s\n' '$tool_sha' deploy-release.py '$manifest_sha' release.json | sha256sum --check --status"
ssh -t "${ssh_opts[@]}" "$vps" /bin/bash
```

Enter the key passphrase at the local OpenSSH prompt for the selected key. Each `ssh` or `scp` invocation can prompt again. The final `ssh -t` opens the VPS terminal for step 3, where `sudo -v` uses the deploy account's existing sudo authentication. If host-key verification fails, stop and verify the server fingerprint through the trusted operator channel before continuing.

A pre-existing directory causes mkdir to fail. On retry, inspect the existing directory and both hashes independently; do not copy over it. A failed transfer can leave a partial private directory. The tool reads configuration only from /opt/mortis-ai/deploy and does not infer it from its installation location.

## 3. Inventory and capture the unchanged-state reference

Execute in the **same Bash session on the VPS** through the end of step 4. Keep other operator release and maintenance actions paused for the observation. Application traffic can continue. Refresh the existing sudo ticket in this terminal. Stop if the exact noninteractive Docker command is unavailable; no permissions change is part of this procedure.

```bash
set -euo pipefail
set +x
test "$(id -un)" = deploy
test "$(hostname)" = mortis-ai-prod-01
tool_sha=2c87b7f99142917bce50bcb66a5f6687b4304383a65063c0d81378a1aa41c16f
manifest_sha=388d86394b25c4311178f762e302ab7a81b1e8cbed70075a7327ce94dc79d71f
bundle="$HOME/mortis-preflight-$tool_sha"
(cd "$bundle" && printf '%s  %s\n' "$tool_sha" deploy-release.py "$manifest_sha" release.json | sha256sum --check --status)
base=/opt/mortis-ai/deploy
project=mortis-ai-production
cd "$base"
test "$(pwd -P)" = "$base"
printf '%s  %s\n' da6ef0d107c66a535d857f42b28b7a452a370d9422fd25245fe1ff3a9b56375d compose.yaml \
  f700c86aee8d20c6ecff4cb09a0cd5a3fa3cedd4e62b9e40ee4d86218388ce2a Caddyfile | sha256sum --check --status
test -f .env && test ! -L .env || exit 1
test "$(stat -c '%u:%a:%h' .env)" = "$(id -u):600:1"
if grep -Eq "^[[:blank:]]*(export[[:blank:]]+)?['\"]?(COMPOSE_|DOCKER_)" .env; then
  echo 'Compose or Docker control settings require manual review.' >&2; exit 1
fi
sudo -v
d() { /usr/bin/env -i PATH=/usr/bin:/bin HOME="$HOME" LANG=C /usr/bin/sudo -n -H /usr/bin/docker --host unix:///var/run/docker.sock "$@"; }
c() { d compose -p "$project" --env-file "$base/.env" -f "$base/compose.yaml" "$@"; }
d version --format '{{.Server.Version}}'
d compose version
backend='ghcr.io/azuneko1110/mortis-ai-backend@sha256:f014f60300f2ec136f2c6c173405d6608cb78e79157761ad1fa7a23770465871'
frontend='ghcr.io/azuneko1110/mortis-ai-frontend@sha256:536f63788162b549dc2b32530d53ac44ac479b43713326f6a63385b11a518c70'
for service in postgres caddy backend frontend; do
  id=$(c ps -q "$service")
  test -n "$id"
  d inspect --format '{{.Name}} {{.Id}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id"
  if [[ $service == backend || $service == frontend ]]; then
    ref=$(d inspect --format '{{.Config.Image}}' "$id")
    test "$ref" = "${!service}"
    test "$(d inspect --format '{{.Image}}' "$id")" = "$(d image inspect --format '{{.Id}}' "$ref")"
    printf '%s %s\n' "$service" "$ref"
  fi
done
# Query only identity and schema metadata using existing in-container variables.
v19=$(c exec -T -e 'PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=15000' \
  postgres sh -ec 'exec psql -XqAtw -h /var/run/postgresql -p 5432 -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT current_setting('transaction_read_only') = 'on'
   AND current_database() = 'mortis_ai_production' AND current_schema() = 'public'
   AND current_setting('server_version_num')::int / 10000 = 17
   AND (SELECT state='COMPLETE' FROM public.installation_state WHERE singleton)
   AND bool_and(success AND type='SQL' AND checksum IS NOT NULL)
   AND array_agg(version ORDER BY installed_rank) = ARRAY(SELECT i::varchar FROM generate_series(1,19) i)
FROM public.flyway_schema_history;
SQL
)
test "$v19" = t
verifier_ids() { d ps -aq --no-trunc --filter "name=^/${project}-release-verifier$"; }
left=$(verifier_ids)
test -z "$left"

snapshot() (
  set -euo pipefail
  sha256sum .env compose.yaml Caddyfile
  stat --printf='%i %u %g %a %s %y\n' .env
  # Capture all project containers, including pre-existing stopped/one-off containers.
  ids=$(d ps -aq --no-trunc --filter "label=com.docker.compose.project=$project" | sort)
  test -n "$ids"
  for id in $ids; do
    d inspect -f '{{.Id}} {{.Image}} {{.Config.Image}} {{.State.StartedAt}} {{.RestartCount}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id"
  done
  c --profile maintenance config --format json 2>/dev/null | sha256sum
)
before=$(snapshot)
```

The comparison keeps .env and rendered-model fingerprints in shell memory. Do not echo the snapshot, enable tracing, print Compose config or paste full Docker inspection output. Container configuration is immutable for an existing container ID. The additional start time and restart count detect a restart that retains the same ID.

## 4. Run exactly one guarded preflight and compare

```bash
preflight_rc=0
/usr/bin/python3 -I "$bundle/deploy-release.py" --manifest "$bundle/release.json" --expect-noop || preflight_rc=$?
after=$(snapshot)
left=$(verifier_ids)
test -z "$left" || { echo 'Verification container remains; inspect before retry.' >&2; exit 1; }
test "$before" = "$after" || { echo 'Production inventory or configuration changed; investigate.' >&2; exit 1; }
test "$preflight_rc" -eq 0 || { echo "Preflight failed ($preflight_rc); observed application and configuration comparison passed." >&2; exit 1; }
echo 'Baseline no-op preflight and independent no-change comparison passed.'
```

Acceptance requires **Verified application changes: none**, exit zero, matching snapshots and an empty reserved-name query. If observation fails, cleanup or unchanged state is unverified. Reconnect through the authorized account to inspect the same project and reserved name. Do not start another verifier, remove containers, replace configuration or activate a release as recovery. This baseline result only qualifies the no-op path; single-service and paired cutovers still require a disposable production-shaped rehearsal.

## Operator checklist

- [ ] Mac Terminal is running Bash, the required tools resolve, and the GitHub account can read the private repository.
- [ ] Step 1 passed for the publisher run and attempt, archive digest, manifest, both image refs and both CI workflows.
- [ ] Explicit production approval is recorded before SSH. The passphrase-protected identity and previously trusted host key are available on the Mac.
- [ ] On the VPS, both transferred hashes match and step 3 confirms the expected live baseline.
- [ ] Step 4 reports zero changes, exits successfully, matches the before/after snapshots and finds no remaining verifier.

## Keep the preflight result

The no-op preflight creates no durable release record. The operator can retain the
run URL, hashes, time and sanitized acceptance line with the baseline evidence.
