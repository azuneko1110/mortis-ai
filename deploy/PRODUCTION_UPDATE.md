# Application releases on the production VPS

## Release boundary

Backend CI runs Java 25 Maven verification, including disposable PostgreSQL integration tests. Frontend CI runs pnpm checks, Chromium, and the offline deployment tests. The manual publisher on canonical main builds both Linux AMD64 images, records their immutable GHCR digests and source revision, and produces one paired release.json. Publication and deployment have separate operator approvals. The release tool uses the existing Caddy, Compose, PostgreSQL 17/pgvector, application volumes and production environment.

The release tool supports application-only changes against the reviewed V19 installation on mortis-ai-prod-01. Manual selection of one service requires an API-compatible mixed pair. Review and test that combination, including the brief backend-first interval of a combined update. [Publishing and release records](README.md#manually-publish-production-images-to-ghcr)

For the first authorized tool check on the original V19 image pair, follow the [guarded baseline preflight](FIRST_PRODUCTION_PREFLIGHT.md). For a fresh installation, start with the [production setup guide](README.md).

A routine manual update has three stages.

1. **Publish and verify.** Confirm both CI checks passed for the release commit. Publish the image pair and verify its digests so you know exactly which images the manifest identifies.
2. **Preflight on the VPS.** Use the reviewed tool to check the selected images against the running services and database before changing the application.
3. **Apply and check.** After operator approval, Apply repeats the checks, activates the changed services and records the result. Check the application in a browser and retain the release record ID for a possible rollback.

## Operator prerequisites

- Use the existing deploy account in an authorized VPS terminal and its existing sudo Docker access. The tool invokes sudo non-interactively against /usr/bin/docker on the local rootful socket. Refresh the operator's existing sudo session if necessary. Registry access must work in that sudo context.
- Run a trusted reviewed copy of scripts/deploy-release.py using the system Python 3 on Ubuntu. The tool checks the fixed project directory, canonical Compose and Caddyfile bytes, service configuration hashes, one running container per service, required mounts, and a private operator-owned 0600 .env with one literal digest assignment for each application. Reconcile legitimate deployment overrides, Compose version/hash changes, configuration drift or ownership differences separately; never change production permissions to make a preflight pass.
- Obtain release.json from the successful canonical **Publish production images** run. Verify both CI successes on the exact commit and compare both refs and the run URL with the authenticated Actions artifact. Manifest syntax and OCI labels alone do not authenticate an artifact. Keep the release file private and retain both previous images. Use the current backup/recovery decision for the workspace.
- Serialize manual configuration edits and maintenance with releases. The tool takes a nonblocking flock on the deployment directory inode. It rechecks the original environment bytes and live fleet before replacing the environment file. External tools must honor the same maintenance window.

## Commands for a future authorized release

The default is preflight. It requires cached candidate images, runs a named verification-only installer on the existing database network, checks its removal and probes HTTPS. A changed pair requires a temporary private candidate environment; a matching pair uses the existing file. The baseline option `--expect-noop` rejects a changed pair before launching the verifier. For an uncached candidate, an authorized operator may pre-pull the digest refs from the verified manifest, or use apply, which pulls and then performs the full preflight before activation.

```sh
# Set RELEASE_TOOL to the absolute path of the separately installed, reviewed script.
/usr/bin/python3 -I "${RELEASE_TOOL:?set the verified tool path}" --manifest /home/deploy/releases/release.json
/usr/bin/python3 -I "$RELEASE_TOOL" --manifest /home/deploy/releases/release.json --apply
```

For an approved frontend-only or backend-only release, add `--only frontend` or `--only backend` to both commands. Apply checks the approved selected images and pulls only application digests needed for that selection and its backend schema evidence. A frontend-only release can therefore cache its paired backend image and run its verifier without replacing the running backend. Both the paired and retained backend must be schema-compatible. The operator approves the selected mixed-version API combination.

## Schema evidence

1. A read-only psql session checks the live database identity, public schema, PG17, installation COMPLETE and the complete ordered successful V1–V19 SQL history.
2. The installer uses the **actual selected backend digest** and the existing production database connection. Its new verify-release-schema command configures read-only JDBC connections, uses the packaged Flyway resolvers and validates checksums with an empty ignore-pattern list. It requires every resolved/applied migration to be successful, the current version to equal the application's required version, and installation/ownership validation to pass. The default Flyway target exposes pending migrations even if a developer forgot to raise the application version.
3. The single previously verified backend digest from commit a8e2c45efbe625aab63a58871e7ba15f8ee51e64 (the source label inside that image, from the original private history; `6cb113a` in this repository) predates this command. Only that exact digest and revision may use its packaged V19 verify-schema alongside the exact live V19 history check. Any other backend without strict verification requires manual review.

An unavailable database, pending migration, failed history, changed checksum, future migration or unknown verifier stops the release. The operator follows the separately approved manual schema procedure for migration-bearing releases. Application readiness still depends on container startup and HTTP behavior. [Installation CLI](../backend/src/main/java/com/mortisai/installation/InstallationCommand.java)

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
