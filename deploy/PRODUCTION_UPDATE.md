# Application releases on the production VPS

## Release boundary

Backend CI runs Java 25 Maven verification, including disposable PostgreSQL integration tests. Frontend CI runs pnpm checks, Chromium, and the offline deployment tests. The manual publisher on canonical main builds both Linux AMD64 images, records their immutable GHCR digests and source revision, and produces one paired release.json. Publication and deployment have separate operator approvals. The release tool uses the existing Caddy, Compose, PostgreSQL 17/pgvector, application volumes and production environment.

The release tool supports application-only updates on a compatible schema and paired releases with database migrations. The exact legacy V19 backend has a separate verification path. Manual selection of one service requires an API-compatible mixed pair. Review and test that combination, including the brief backend-first interval of a combined update. [Publishing and release records](README.md#manually-publish-production-images-to-ghcr)

For a fresh installation, start with the [production setup guide](README.md).

A routine manual update has three stages.

1. **Publish and verify.** Confirm both CI checks passed for the release commit. Publish the image pair and verify its digests so you know exactly which images the manifest identifies.
2. **Preflight on the VPS.** Use the reviewed tool to check the selected images against the running services and database before changing the application.
3. **Apply and check.** After operator approval, Apply repeats the checks, activates the changed services and records the result. Check the application in a browser and retain the release record ID for a possible rollback.

## Operator prerequisites

- Use the existing deploy account in an authorized VPS terminal and its existing sudo Docker access. The tool invokes sudo non-interactively against /usr/bin/docker on the local rootful socket. Refresh the operator's existing sudo session if necessary. Registry access must work in that sudo context.
- Run a trusted reviewed copy of scripts/deploy-release.py using the system Python 3 on Ubuntu. The tool checks the fixed project directory, canonical Compose and Caddyfile bytes, service configuration hashes, one running container per service, required mounts, and a private operator-owned 0600 .env with one literal digest assignment for each application. Reconcile legitimate deployment overrides, Compose version/hash changes, configuration drift or ownership differences separately; never change production permissions to make a preflight pass.
- Obtain release.json from the successful canonical **Publish production images** run. Verify both CI successes on the exact commit and compare both refs and the run URL with the authenticated Actions artifact. Manifest syntax and OCI labels alone do not authenticate an artifact. Keep the release file private and retain both previous images. Use the current backup/recovery decision for the workspace.
- Serialize manual configuration edits and maintenance with releases. The tool takes a nonblocking flock on the deployment directory inode. It rechecks the original environment bytes and live fleet before replacing the environment file. External tools must honor the same maintenance window.

## Verify each newly installed tool

On an independent trusted checkout review the complete release script and its tests at the approved immutable revision. Record the revision and digest in the operator approval record. Obtain the expected digest through that independent channel. On the workstation:

```bash
set -euo pipefail
git show "${REVIEWED_REV:?}:deploy/scripts/deploy-release.py" | sha256sum
```

On the VPS use a new deploy-owned 0700 directory and install the reviewed file there as deploy, mode 0400. Supply its absolute path and the independently recorded hash. Repeat this check before running the tool:

```bash
set -euo pipefail
[[ "$EXPECTED_TOOL_SHA256" =~ ^[a-f0-9]{64}$ ]]
test -f "$RELEASE_TOOL" && test ! -L "$RELEASE_TOOL" || exit 1
test "$(stat -c '%U:%a' "$RELEASE_TOOL")" = deploy:400
printf '%s  %s\n' "$EXPECTED_TOOL_SHA256" "$RELEASE_TOOL" | sha256sum --check --strict
```

The historical preflight's tool hash applies only to its original bytes. Its Compose and Caddyfile hashes also differ from the current script's file pins. Confirm the actual host files pass the reviewed tool's baseline check. Stop for separate configuration review on any mismatch.

## Release with database migrations

**Current status:** no recovery VM is provisioned, so the automated mode below stops at its recovery check. Use the manual checkpoint procedure in the [backup README](backup/README.md#migration-checkpoints) (stop writers, checkpoint, drill on the Mac, run the candidate installer, start writers) until the recovery step is reworked.

Use a candidate backend that includes the `plan-schema` installer command. Install the reviewed release script, backup tools and [recovery VM command](backup/README.md#migration-checkpoints) once. Keep the recovery tool for the **currently running** schema available on the recovery VM. Select a maintenance window free of other writers and scheduled backup jobs. Cache both candidate images for a standalone preflight.

```sh
python3 -I "$RELEASE_TOOL" --manifest "$MANIFEST" --with-migrations
python3 -I "$RELEASE_TOOL" --manifest "$MANIFEST" --with-migrations --apply
```

Preflight displays the live and candidate versions and the pending SQL from the candidate image. With pending migrations it checks the backup repository, collector permission and isolated recovery VM. Apply repeats preflight. Approve the displayed version transition to stop the application writers. The tool captures PostgreSQL, portraits and the current deployment files together, uploads the checkpoint, and restores that exact snapshot on the recovery VM. It records the snapshot ID in the release journal before the drill. After a successful drill it rechecks the stopped fleet and plan, runs the candidate installer and verifies the resulting schema. A second prompt authorizes starting the new writers. Both application services then start and pass the existing health and HTTPS checks. With no pending SQL, the ordinary application release path applies.

If the backup, restore or migration fails after shutdown, writers stay stopped. Inspect the journal's maintenance phase, snapshot ID, live Flyway history and active image pair before recovery. An interruption may leave some migrations committed. Use the [checkpoint restore drill](backup/README.md#restore-drill-on-the-mac) or a reviewed forward repair. After writers have started, restoring an older checkpoint can discard new writes. Application-only rollback is unavailable for a schema-changing release record.

This release changes the pinned Compose file to pass `CHAT_IMAGES_ENABLED`.
Review and install the matching Compose and release tool together. If upgrading
a running V24 fleet, reconcile this configuration change with the current image
pair before migration preflight. Confirm the running configuration hashes match.
This release required V25. Before the V24 → V25 upgrade, retain the V24
restore tool for the pre-upgrade checkpoint and verify that PostgreSQL provides
`pg_trgm` and the migration user can create the extension. Rehearse the upgrade
with representative message volume to budget downtime and disk space for the GIN
index. Run the coordinated procedure above with writers stopped. Verify ordered
V1–V25 history and run the V25 restore drill on a new backup. Set
`CHAT_IMAGES_ENABLED=false` for a text-only provider. Existing V24 media paths are unchanged.

V26 drops the unused tables of the removed
character event feature (`character_event_progress`, `character_event_invitations`,
`character_event_scenes`) and the `character_state_settings.natural_event_invitations_enabled`
column. The drop cannot be undone without a backup. Before the V25 → V26 upgrade, retain
the V25 restore tool for the pre-upgrade checkpoint, run the coordinated procedure above
with writers stopped, verify ordered V1–V26 history and run the V26 restore drill on a new backup.

V27 adds `gallery_images` and `gallery_image_cleanup`
for the private gallery. It changes no existing table. Before the V26 → V27 upgrade, retain
the V26 restore tool for the pre-upgrade checkpoint; afterwards run the V27 restore drill on
a new backup. Install the matching `collect.py`, `restore-test.py`, `verify-checkpoint.py`
and release tool.

This release also changes the pinned Caddyfile: `/resources/gallery` accepts 11 MiB requests,
every other path keeps 6 MiB. Reconcile and reload it before the application release. If the
host's Caddyfile also serves other sites, merge only this change. Gallery files live in
`gallery/` inside the existing media volume, so the Compose file is unchanged. Each account
may store 1 GiB by default (`GALLERY_MAX_BYTES`). Backups stage the whole volume: keep the
total below half of the backup policy's `max_staging_bytes` and check free disk space.

The default `ANTHROPIC_MODEL` is now `claude-opus-5-6`, which changes the pinned Compose file.
Install the matching Compose file and release tool together, and reconcile the Compose change
with the current image pair before the next release. An `ANTHROPIC_MODEL` set in `.env` still
takes precedence. No migration is involved.

The current backend requires V30, which adds guest accounts: the `GUEST` role, optional
credentials on `app_users`, `characters.copied_from_id`, `guest_daily_usage` and
`guest_network_keys`. Existing accounts and characters keep their data. Before the V29 → V30
upgrade, retain the V29 restore tool for the pre-upgrade checkpoint; afterwards run the V30
restore drill on a new backup. This release changes the pinned Compose file to pass the
`GUEST_*` settings and `TRUST_CLIENT_IP_HEADER`. Install the matching Compose file,
`restore-test.py` and release tool together, and reconcile the Compose change with the current
image pair before migration preflight. The Caddyfile is unchanged.

Guest access stays off until `GUEST_ACCESS_ENABLED=true`. Turning it on makes every published
character, with its system prompt and enabled lore, readable without an account: tell the
authors first. To stop it, set `false` and recreate the backend; existing guests can then no
longer request replies.

V29 adds `published_at` and `copied_from_author` to
`characters`, a constraint that keeps copies private, and an index for the public list. Every
existing character stays private. Before the V28 → V29 upgrade, retain the V28 restore tool for
the pre-upgrade checkpoint; afterwards run the V29 restore drill on a new backup with the
matching `restore-test.py`. The Compose file and Caddyfile are unchanged.

V28 adds `daily_message_usage` for the daily limit of
member accounts. It changes no existing table. Before the V27 → V28 upgrade, retain the V27
restore tool for the pre-upgrade checkpoint; afterwards run the V28 restore drill on a new
backup. This release changes the pinned Compose file to pass `MEMBER_DAILY_MESSAGES`
(default 100). Install the matching Compose file, `restore-test.py` and release tool together,
and reconcile the Compose change with the current image pair before migration preflight.

### V24 with a manual backup on the operator's Mac

The V24 image creates the private `chat-images/` subdirectory on first use. The existing
production Compose mount and a recursive `portraits.tar` cover portraits, chat originals
and thumbnails together. On the VPS, verify the cached backend digest from the authenticated
candidate manifest before the maintenance window:

```sh
sudo -n -H /usr/bin/docker --host unix:///var/run/docker.sock run --rm --pull never \
  --network none --read-only --entrypoint sh "${CANDIDATE_BACKEND:?set the verified backend digest reference}" \
  -ec 'test "$CHAT_IMAGE_STORAGE_DIR" = /var/lib/mortis/portraits/chat-images'
```

For V23 → V24, first restore the V23 dump and media on the Mac and rehearse the candidate
installer on that isolated database. During the approved window stop all writers, capture a
fresh V23 dump, the complete media volume, private deployment files and current image refs,
and verify the transferred checksums and the V23 restore. Keep writers stopped through the
upgrade and candidate verification. Use the manual installer and activation sequence below
with the authenticated V24 release manifest and V23 rollback media. The automated
`--with-migrations` workflow requires its configured remote backup and recovery services.

On subsequent V24 manual backups, restore the database in isolation and check the media
archive against **that restored database**, including uploads still awaiting a message.
From the checkout on the Mac, set `RESTORE_CONTAINER` to the isolated PostgreSQL container ID
and `CAPTURE` to the private directory with the checksum-verified `portraits.tar`.
This example uses the Mac drill's database and login.

```sh
(
  set -eu
  umask 077
  rows=$(mktemp "${CAPTURE:?}/.chat-image-sizes.XXXXXXXX")
  trap 'rm -f "$rows"' EXIT
  docker --context desktop-linux exec "${RESTORE_CONTAINER:?}" psql -XAtqw -v ON_ERROR_STOP=1 \
    -U postgres -d mortis_restore \
    -c 'SELECT storage_key, file_size, thumbnail_size FROM public.message_images' > "$rows"
  python3 -I deploy/backup/restore-test.py check-chat-tar "$CAPTURE/portraits.tar" "$rows"
)
```

## Manual V19 to V20 maintenance window

These steps document the historical V20 release.

1. Obtain distinct approvals for the migration and for starting V20 writers. Review V20 DDL, the published pair and its CI/provenance. Retain both legacy digests, the old private environment and the reviewed V19 recovery checkout at `7648595500038ee68de16ed6757646d1392e5817`. Verify recent V19 collector media by isolated restore with that checkout. The collector expects a running fleet and copies portraits after its online SQL snapshot. Its remote verified tag and archive inventory alone cannot establish a rollback checkpoint.
2. As deploy on mortis-ai-prod-01, exclude releases, backup jobs and other operators throughout maintenance. Start a clean Bash session without Compose, Docker or image environment overrides. Keep command tracing disabled. Verify the original healthy pair using the hash-checked tool with the authenticated legacy manifest and `--expect-noop`. Verify source, revision, Linux/amd64 and RepoDigests for both cached candidate images against the authenticated V20 manifest, using the image checks in the preflight procedure with **candidate** values. Rehearse the migration and recovery on a separate restored copy first.
3. Prepare a private checkpoint outside the volumes and a candidate env in the deployment filesystem. In the following commands `V20_MANIFEST` names the authenticated paired artifact. Keep the same shell and abort on any failed check.

```bash
set -euo pipefail
umask 077
cd /opt/mortis-ai/deploy
base=$PWD
checkpoint=$(mktemp -d "$HOME/mortis-v19-checkpoint.XXXXXXXX")
candidate=$(mktemp "$base/.env.v20.XXXXXXXX")
cp --preserve=mode,ownership .env "$candidate"
cp .env compose.yaml Caddyfile "$checkpoint/"
chmod 600 "$checkpoint"/{.env,compose.yaml,Caddyfile}
be=$(jq -er '.images.BACKEND' "$V20_MANIFEST")
fe=$(jq -er '.images.FRONTEND' "$V20_MANIFEST")
# Edit only BACKEND_IMAGE and FRONTEND_IMAGE in the candidate to those literal refs.
# Review the image-only change privately; never print or source a rendered env.
d() { sudo -n -H /usr/bin/docker --host unix:///var/run/docker.sock "$@"; }
cenv() { local envfile=$1; shift; d compose -p mortis-ai-production --env-file "$envfile" -f "$base/compose.yaml" "$@"; }
c() { cenv "$base/.env" "$@"; }
v() { cenv "$candidate" "$@"; }
v --profile maintenance config --format json | jq -e --arg be "$be" --arg fe "$fe" '
  .name=="mortis-ai-production" and .services.installer.image==$be and
  .services.backend.image==$be and .services.frontend.image==$fe' >/dev/null
# Compare full models privately after substituting only the approved refs.
c --profile maintenance config --format json | jq -S --arg be "$be" --arg fe "$fe"   '.services.installer.image=$be | .services.backend.image=$be | .services.frontend.image=$fe' > "$checkpoint/expected.json"
v --profile maintenance config --format json | jq -S . > "$checkpoint/candidate.json"
cmp "$checkpoint/expected.json" "$checkpoint/candidate.json"
c stop frontend backend
```

4. Verify both application containers are stopped, PostgreSQL remains healthy and all other writers, including imports, cleanup and direct SQL clients, are quiesced. Keep writers stopped. After verifying the live portrait mount and volume project labels, capture the coordinated checkpoint:

```bash
pg=$(c ps -q postgres)
pgimage=$(d inspect -f '{{.Image}}' "$pg")
c exec -T postgres sh -ec 'exec pg_dump -Fc -w -h /var/run/postgresql -U "$POSTGRES_USER" -d mortis_ai_production' > "$checkpoint/database.dump"
d run --rm --pull never --network none --read-only --user 0:0 \
  --mount type=volume,src=mortis-ai-production_portraits,dst=/portraits,readonly \
  --entrypoint tar "$pgimage" -C /portraits -cf - . > "$checkpoint/portraits.tar"
(cd "$checkpoint" && sha256sum database.dump portraits.tar .env compose.yaml Caddyfile > SHA256SUMS && sha256sum -c SHA256SUMS)
```

   Record the legacy image refs/revisions, PostgreSQL digest, volume identities and checksums privately off-host. Verify the transferred checkpoint by restoring the dump with exit-on-error into an empty isolated PG17/pgvector database and extracting portraits into a new directory. Check exact V19 history, ownership validation, active administrator, data counts and every referenced portrait key/size against restored files. Use V19 tooling for a V19 collector bundle. This manually captured dump/tar pair has a different format. Proceed only with a demonstrated recoverable checkpoint and matching legacy runtime settings.
5. With writers still stopped, invoke the **candidate** installer against the confirmed production database. Record success for both commands:

```bash
installer() { v --profile maintenance run --rm -T --no-deps --pull never installer "$@" --confirm-database=postgres:5432/mortis_ai_production; }
installer --installation-command=upgrade-schema --acknowledge-backup=true
installer --installation-command=verify-release-schema
```

   Check exact ordered successful V1–V20 SQL history and the physical index using the catalog checks in the release and restore tools. Confirm backup media and the legacy recovery plan are still available. On failure keep writers stopped and inspect state before attempting recovery.
6. After separate writer-start approval, confirm the active .env still matches the checkpoint and candidate permissions/group match the original. Atomically activate the candidate and start the reviewed pair:

```bash
cmp .env "$checkpoint/.env"
test "$(stat -c '%U:%G:%a' "$candidate")" = "$(stat -c '%U:%G:%a' .env)"
mv -T "$candidate" .env
c up -d --no-deps --no-build --pull never --wait --wait-timeout 180 backend
c up -d --no-deps --no-build --pull never --wait --wait-timeout 180 frontend
/usr/bin/python3 -I "$RELEASE_TOOL" --manifest "$V20_MANIFEST" --expect-noop
```

   Verify external HTTPS, login, existing conversations and portraits. Capture and drill a V20 backup using the matching V20 restore tool. For a subsequent upgrade to V24, follow the current schema procedure above.

Before V20 writer startup, recovery to V19 requires restoring the verified coordinated checkpoint into clean storage, including portraits, private configuration and matching V19 image pair, then verifying V19 before serving traffic. Once a V20 writer starts, restoring that checkpoint discards subsequent changes including session/background writes. Quiesce again, preserve the V20 database and files, prefer reviewed forward recovery, and obtain explicit data-loss or reconciliation approval for point-in-time recovery. An application rollback record cannot downgrade the database.

## Commands for a future authorized release

The default is preflight. It requires cached candidate images, runs a named verification-only installer on the existing database network, checks its removal and probes HTTPS. A changed pair requires a temporary private candidate environment; a matching pair uses the existing file. The baseline option `--expect-noop` rejects a changed pair before launching the verifier. For an uncached candidate, an authorized operator may pre-pull the digest refs from the verified manifest, or use apply, which pulls and then performs the full preflight before activation.

```sh
# Set RELEASE_TOOL to the absolute path of the separately installed, reviewed script.
/usr/bin/python3 -I "${RELEASE_TOOL:?set the verified tool path}" --manifest /home/deploy/releases/release.json
/usr/bin/python3 -I "$RELEASE_TOOL" --manifest /home/deploy/releases/release.json --apply
```

For an approved frontend-only or backend-only release, add `--only frontend` or `--only backend` to both commands. Apply checks the approved selected images and pulls only application digests needed for that selection and its backend schema evidence. A frontend-only release can therefore cache its paired backend image and run its verifier without replacing the running backend. Both the paired and retained backend must be schema-compatible. The operator approves the selected mixed-version API combination.

## Schema evidence

1. A read-only psql session checks the live database identity, public schema, PG17, installation COMPLETE and contiguous, ordered, successful SQL history starting at V1. The pinned legacy backend requires exactly V1–V19.
2. The installer uses the **actual selected backend digest** and the existing production database connection. Its new verify-release-schema command configures read-only JDBC connections, uses the packaged Flyway resolvers and validates checksums with an empty ignore-pattern list. It requires every resolved/applied migration to be successful, the current version to equal the application's required version, and installation/ownership validation to pass. The default Flyway target exposes pending migrations even if a developer forgot to raise the application version.
3. The single previously verified backend digest from commit a8e2c45efbe625aab63a58871e7ba15f8ee51e64 (the source label inside that image, from the original private history; `6cb113a` in this repository) predates this command. Only that exact digest and revision may use its packaged V19 verify-schema alongside the exact live V19 history check. Any other backend without strict verification requires manual review.

Application-only releases stop on pending migrations. Select the explicit migration mode to review and apply them. Both modes require a reachable database, matching checksums and successful history with no future migrations. [Installation CLI](../backend/src/main/java/com/mortisai/installation/InstallationCommand.java)

## Activation and observations

The operator receives a release record ID. The private .releases directory holds per-attempt JSON containing the previous and selected digest/revision per application, timestamp, status, and failure observations when available. A checking or applying record survives process interruption. The tool compares the complete rendered candidate Compose model with the expected image-only change and preserves all other .env bytes, file mode and group. It records the intended change durably before atomic replacement.

Compose recreates changed services sequentially with dependencies disabled, pulling and building disabled, and a bounded health wait. Final checks compare live container image IDs against the approved digest and require untouched services to retain their container IDs. The TLS-verified /login probe uses mortisai.app on loopback through local Caddy. An external browser check covers public DNS, HTTPS, login, existing conversation history and portraits. Backend health is TCP and frontend health is loopback HTTP 204. Production verification requires no generation or embedding requests.

The service pair change is non-atomic. A backend restart can interrupt streams and the frontend can briefly be unavailable. On failure, inspect the stage, exit code, recorded actual image refs/IDs and health. Child stdout/stderr, resolved Compose environment, provider secrets, database contents and container logs are excluded from records. If inventory is unavailable the record explicitly says unknown. A forced shutdown can leave a private .env.release-* staging file; treat it like the live .env.

## Controlled rollback

Use the successful release's record ID. The tool checks that its recorded target matches the current healthy running pair and verifies the exact previous digests, revisions, database compatibility, configuration and health again.

```sh
/usr/bin/python3 -I "${RELEASE_TOOL:?set the verified tool path}" --rollback RECORD_ID
/usr/bin/python3 -I "$RELEASE_TOOL" --rollback RECORD_ID --apply
```

After a partial or interrupted release, preserve the record and compare the actual containers to both recorded pairs and the active image assignments. A failed health gate, uncertain state or mixed configuration requires operator recovery. The tool stops automatically and does not attempt a second rollout. Reconcile only the two application refs through an approved recovery procedure after verifying the chosen backend against the live database. Retain all storage and post-release writes. Any database restore or schema change needs its own recovery plan and authorization.

## Local verification

```sh
python3 -B -m unittest discover -s deploy/tests -p 'test_*.py'
```

The release tests use temporary private environment files and a Docker double. The packaged installer integration assertions run in the backend CI integration profile using its disposable PostgreSQL fixture. Rehearse the exact candidate on a disposable production-shaped stack before first VPS activation.

## Phase 1 — verify a published release in Actions

The manual **Verify published production release** workflow checks GitHub and GHCR from a GitHub-hosted runner. Both `preflight` and `apply` record the intended operation in the summary. Both choices verify the complete published pair, including for a single-service selection. The existing operator procedure above is still required for host preflight and deployment.

1. Once the workflow is on the default branch, open **Actions → Publish production images**. Choose a successful run on `main` with its artifact still available. Open the intended attempt. The run ID and attempt number are in the publisher summary URL ending in `/actions/runs/<id>/attempts/<attempt>`. Copy the complete 40-character commit SHA from that summary.
2. Open **Actions → Verify published production release → Run workflow**. Select branch `main`. Enter the run ID, attempt and full lowercase SHA from step 1. Select `full` and `preflight` for a first check and click **Run workflow**.
3. Open the new verification run's **Summary**. A **PASS** identifies the publisher attempt, commit, artifact ID, archive digest and both verified GHCR references. Compare these with the selected release. For a negative test, dispatch again with one hexadecimal character changed in the expected SHA. Expect **FAIL** at the publisher identity check and a failed job.

The verifier uses the built-in job token with read access to contents, Actions and both GHCR packages. Its only checkout is the verification code at the dispatch SHA. The publisher run and the selected attempt must both be successful. Each named CI workflow's latest main-push run for the release SHA must be successful. An incomplete result set fails verification. The downloaded ZIP must match GitHub's recorded SHA-256. The verifier reads the single root `release.json` in memory and verifies both registry references by digest, following the AMD64 manifest and configuration to check the platform and OCI source/revision labels.

On failure, inspect the stage in the summary. Check the original run, CI conclusions, artifact retention (90 days), or package read access as appropriate. Signed download URLs, credentials and raw API responses stay out of the verifier's diagnostics. PASS is point-in-time evidence about the published images. Live schema, application health and mixed-version API compatibility are checked separately by the existing release procedure and the operator.

## Automated deployment design status

Automatic deployment experiments are paused. Actions publishes and verifies images.
An independent operator approves and runs production releases on the host. The design notes
below describe requirements for any future automation. Keep execution credentials off Actions.

- **Approval.** The recorded November 2026 review found a private personal Free
  repository and no configured environments. That review found that private required
  reviewers needed Enterprise, even where a lower tier supported environments.
  Recheck [environment protection availability](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
  before implementation. Dispatch and branch review alone cannot authorize deployment.
  A production environment would need protected main, independent required reviewers,
  self-review prevention, appropriate administrator bypass restrictions, and an
  environment-bound job and credential.
- **Release identity.** Manual dispatch on protected canonical main selects a numeric
  publisher run ID, attempt, full SHA and service choice. Pin workflow source and
  action SHAs, grant read-only contents/actions/packages access for verification,
  and never execute artifact-provided scripts. Verify repository, workflow, ref,
  successful run/attempt and both CI results for the exact commit. Check the paired
  artifact digest, manifest, both registry index digests, AMD64 platform and OCI
  source/revision labels. Reject incomplete, expired or mismatched artifacts.
  Retain immutable proof and show the selected SHA to the reviewer.
- **Host access.** Prefer a short-lived deploy-only identity bound to the approved
  repository, workflow and ref. Pin the host key out of band. Restrict access to
  an administrator-installed dispatcher outside the automation identity’s write
  access, including its policy and release executable. The dispatcher independently
  verifies approval and accepts only a bounded release ID and service selection.
  Exclude personal keys, PTYs, shells, forwarding, Docker membership, general
  Compose arguments and the operator’s sudo grant.
- **Apply and rollback.** Use one production concurrency group for both operations
  with cancellation disabled. Pending jobs can be replaced, so recheck identity
  after approval. Retain the host lock across CLI and workflow callers. Preflight
  and apply the same digest pair with host schema and health gates. On partial
  failure, stop and report the observed pair and recovery record ID. Rollback
  requires separate approval for one known record.
- **Evidence.** Publish sanitized deployment status and a job summary with commit,
  source run/attempt, selected services, previous/target/actual digests, host
  record ID and HTTPS result. Add an external HTTPS probe alongside local Caddy.
  Keep environment files, credentials, database contents and raw logs on the host.
