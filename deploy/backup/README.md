# Production backup and recovery

Two encrypted Restic repositories, one daily job, one monthly drill:

| Layer | Where | Purpose |
| --- | --- | --- |
| Local | `/var/backups/mortis/restic` on the VPS | Fast restore after a mistake or a failed release |
| Off-host | Cloudflare R2 bucket (S3 API) | Recovery when the VPS, its disk or the Hetzner account is lost |
| Drill | Operator's Mac | Monthly proof that a backup restores (database, history, portraits, chat images) |

Each run collects one bundle, stores it in the local repository, then copies exactly
that snapshot to R2 with `restic copy`. A run succeeds only when both repositories hold
the verified snapshot. Once a restore drill has been recorded, the same run applies
retention (7 daily, 4 weekly, 6 monthly) to both repositories. A
[healthchecks.io](https://healthchecks.io) ping reports success or failure so a missed
or failed night raises an alert.

The local repository alone is **not** a backup against server loss: disk failure,
deletion of the server, an account problem or an intruder on the host can take it
with the data. R2 is the copy that survives those.

The application keeps running during the daily job. Migration releases request a
coordinated checkpoint with writers stopped (see [Migration checkpoints](#migration-checkpoints)).

**Schema coverage.** The [restore drill](restore-test.py) runs `pg_restore` into an
empty database, then requires the successful Flyway history to be exactly V1–V30 in
order and checks application tables, columns and indexes (V26 drops the retired
character event tables, so the drill requires them to be absent). A backup from any
other schema version fails the drill. When a backend migration is added, update
`SCHEMA_VERSION` and the schema checks in `restore-test.py`; `deploy/tests/test_backup.py`
fails until they match the backend's migrations. To drill an older backup, use the
`restore-test.py` from the revision that matched its schema.

## Contents and consistency

`collect.py` runs as root through a fixed sudo command. It discovers exactly
one container per production service using Compose labels, verifies the
database/portrait volume identities and backend database target, and records actual
running image IDs and repository digests. It never executes Compose, sources `.env`,
or accepts paths, Docker arguments, database targets or environment overrides.

It produces one uncompressed `bundle.tar` containing:

| Path                                              | Contents                                                                           |
| ------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `database.dump`                                   | PostgreSQL 17 custom-format logical dump (`pg_dump -Fc`)                           |
| `portraits/`                                      | Entire media volume, including `chat-images/`, `gallery/`, pending uploads and unreferenced files |
| `deployment/compose.yaml`, `deployment/Caddyfile` | Deployment configuration                                                           |
| `deployment/.env`                                 | Private runtime configuration, including secrets                                   |
| `metadata.json`                                   | Collection times, container/image identities, actual deployed digests, limitations |
| `checksums.json`                                  | SHA256 of every payload file                                                       |

The dump includes users, password hashes, JDBC sessions and private conversations.
Treat every snapshot as sensitive; Restic encrypts it before it leaves the host. The
collector validates the dump header and `pg_restore --list`; this is **not** a restore
test. Files are copied without following symlinks; unexpected file types, read errors
and changes detected during a copy fail the run.

PostgreSQL provides a consistent SQL snapshot while reads and writes continue. The
later media copy is **not atomic with that snapshot**: a replaced portrait can be
deleted, or an upload can arrive, between the two. The job never pauses uploads or
stops services. A successful daily run therefore means the payload was collected and
both repositories confirmed it, not that the database and files share one exact
instant. The drill checks every referenced portrait, chat original and thumbnail.
For a strict rollback point, take a checkpoint with writers stopped.

`backup.py` runs only as `deploy`. It checks both repository IDs against the
root-owned policy, invokes the collector, backs up to the local repository, checks
Restic's exit status (including partial-backup codes) and queries the returned
snapshot. New snapshots start with a `candidate` tag and are promoted to `verified`
only after that check (promotion changes the snapshot ID). It then copies the
promoted snapshot to R2 and looks it up there by its unique run tag, host and path.
Only then is `/var/lib/mortis-backup/last-success.json` atomically replaced with
both snapshot IDs and `backup_complete` logged. Logs contain structured stage/code
fields and snapshot IDs, never raw Docker/Restic/SQL output, credentials or the ping URL.

Not included: PostgreSQL data files and global roles, Caddy certificate volumes, SSH
keys, the Restic password, R2 credentials, Docker credentials, logs or image layers.
Keep release digests pullable in GHCR; a digest record does not preserve a deleted image.

## Credentials and files

| File | Owner, mode | Contents |
| --- | --- | --- |
| `/etc/mortis-backup/restic-password` | `deploy`, `0600` | Encryption password for **both** repositories |
| `/home/deploy/.config/restic/mortis-offsite.env` | `deploy`, `0600` | R2 repository URL, access key ID, secret, optional ping URL |
| `/etc/mortis-backup/policy.json` | `root`, `0644` | Expected local and R2 repository IDs, staging limits |
| `/var/backups/mortis/restic` | `deploy`, `0700` | Local repository |
| `/var/lib/mortis-backup` | `deploy`, `0700` | Job state, lock and success records |
| `/var/lib/mortis-backup-root` | `root`, `0700` | Collector staging |

`mortis-offsite.env` is parsed as data, never sourced. It accepts exactly these keys
(optional `export` and surrounding quotes), with no spaces, `$` or backticks:

```sh
RESTIC_REPOSITORY=s3:https://<32-hex account ID>.r2.cloudflarestorage.com/<bucket>
AWS_ACCESS_KEY_ID=<R2 access key ID>
AWS_SECRET_ACCESS_KEY=<R2 secret access key>
MORTIS_HEALTHCHECK_URL=https://hc-ping.com/<check UUID>   # optional
```

Only R2 endpoints and `hc-ping.com` UUID URLs are accepted. **Save the Restic password
in a password manager.** Without it neither repository can be decrypted, and the copy
on the VPS disappears with the VPS.

## One-time setup

### 1. Cloudflare R2

1. In the Cloudflare dashboard open **R2 Object Storage** and create a bucket, for
   example `mortis-backups`. Leave public access off.
2. Under **R2 → Manage API tokens**, create a token for the VPS with **Object Read &
   Write**, limited to that bucket. Record the **Access Key ID**, **Secret Access Key**
   and the account ID from the S3 endpoint (`https://<account ID>.r2.cloudflarestorage.com`).
3. Create a second token with **Object Read only** on the same bucket for the Mac drill.
4. Check the current [R2 pricing](https://developers.cloudflare.com/r2/pricing/): this
   workspace is far below the free storage and operation allowances.

### 2. healthchecks.io (optional, recommended)

Create a check with a period of **1 day** and a grace time of **3 hours** (the timer
adds up to 45 minutes of random delay). Copy its ping URL. A failed run sends
`/fail`; a missing ping after the grace time also alerts.

### 3. VPS

Ubuntu 24.04 provides Restic 0.16.4 at `/usr/bin/restic`, Python 3.12 at
`/usr/bin/python3`, rootful Docker at `/var/run/docker.sock` and systemd. The
deployment lives at `/opt/mortis-ai/deploy` with Compose project `mortis-ai-production`.
Do **not** add `deploy` to the Docker group. Run from a reviewed checkout copied to the
VPS (for example `~/mortis-backup-src`, holding `deploy/backup/`):

```sh
sudo apt-get install -y restic
restic version   # expect 0.16.4
sudo install -d -o root -g root -m 0755 /etc/mortis-backup /etc/mortis-backup/docker /usr/local/lib/mortis-backup /var/backups/mortis
sudo install -d -o root -g root -m 0700 /var/lib/mortis-backup-root
sudo install -d -o deploy -g deploy -m 0700 /var/lib/mortis-backup /var/backups/mortis/restic
install -d -m 0700 ~/.config/restic
```

Keep an existing `/etc/mortis-backup/restic-password` or create one (deploy-owned
`0600`), and save it in the password manager before continuing:

```sh
test -f /etc/mortis-backup/restic-password || (umask 077; openssl rand -base64 48 | sudo tee /etc/mortis-backup/restic-password >/dev/null)
sudo chown deploy:deploy /etc/mortis-backup/restic-password && sudo chmod 0600 /etc/mortis-backup/restic-password
```

Write `~/.config/restic/mortis-offsite.env` (mode `0600`) with the keys above, using
an editor rather than shell history. Then initialize both repositories. The R2
repository copies the local chunker parameters so `restic copy` deduplicates:

```sh
umask 077
restic -r /var/backups/mortis/restic --password-file /etc/mortis-backup/restic-password init
(set -a; . ~/.config/restic/mortis-offsite.env; set +a
 export AWS_DEFAULT_REGION=auto RESTIC_PASSWORD_FILE=/etc/mortis-backup/restic-password
 export RESTIC_FROM_REPOSITORY=/var/backups/mortis/restic RESTIC_FROM_PASSWORD_FILE=/etc/mortis-backup/restic-password
 restic init --copy-chunker-params
 restic cat config)
restic -r /var/backups/mortis/restic --password-file /etc/mortis-backup/restic-password cat config
```

(Sourcing the env file is acceptable here only because you wrote it yourself a
moment ago; the job never sources it.) Record both 64-hex `"id"` values in the
password manager next to the password, then write the policy from that record:

```sh
sudoedit /etc/mortis-backup/policy.json   # from deploy/backup/policy.example.json
sudo chown root:root /etc/mortis-backup/policy.json && sudo chmod 0644 /etc/mortis-backup/policy.json
```

Install the programs, sudo rule and units from the reviewed checkout:

```sh
cd ~/mortis-backup-src
sudo install -o root -g root -m 0644 deploy/backup/safety.py /usr/local/lib/mortis-backup/safety.py
sudo install -o root -g root -m 0755 deploy/backup/collect.py /usr/local/sbin/mortis-backup-collect
sudo install -o root -g root -m 0755 deploy/backup/backup.py /usr/local/bin/mortis-backup
sudo visudo -cf deploy/backup/mortis-backup.sudoers
sudo install -o root -g root -m 0440 deploy/backup/mortis-backup.sudoers /etc/sudoers.d/mortis-backup
sudo visudo -c
sudo install -o root -g root -m 0644 deploy/backup/mortis-backup.service deploy/backup/mortis-backup.timer /etc/systemd/system/
sudo systemd-analyze verify /etc/systemd/system/mortis-backup.service /etc/systemd/system/mortis-backup.timer
sudo systemctl daemon-reload
```

Keep `/etc/mortis-backup/docker` empty and root-controlled. Check that `/usr/local/bin`,
`/usr/local/sbin`, `/usr/local/lib/mortis-backup`, the policy and their ancestors are not
writable by `deploy`. The sudo rule authorizes only the collector with no arguments or
the fixed `--checkpoint` argument; it grants no Docker, shell, tar or copy command, but
it does give `deploy` read access to every backed-up secret. Protect that account.
Do not add `NoNewPrivileges=true` to the service: it would block the sudo transition.

## First backup and enabling the timer

```sh
sudo systemctl start mortis-backup.service
sudo systemctl show mortis-backup.service -p Result -p ExecMainStatus
sudo journalctl -u mortis-backup.service --since today --no-pager
cat /var/lib/mortis-backup/last-success.json
/usr/local/bin/mortis-backup check
```

Require `Result=success`, `ExecMainStatus=0`, a new `verified_at` and both full
snapshot IDs, and an empty `/var/lib/mortis-backup` apart from the lock and records.
An old `last-success.json` does not mean the latest attempt succeeded. Then complete
the [restore drill](#restore-drill-on-the-mac) on that snapshot and enable the timer:

```sh
sudo systemctl enable --now mortis-backup.timer
sudo systemctl list-timers mortis-backup.timer
```

The timer runs daily at 03:00 UTC plus up to 45 minutes of random delay, catching up
after downtime. It never restarts application services and never retries on its own.

## Restore drill on the Mac

Run monthly and after any change to the backup tools or a migration. The Mac uses
the **read-only** R2 token, so a drill can never modify the off-host repository.
That token cannot create Restic lock files, so every Restic command here takes
`--no-lock`.

One-time: `brew install restic`, keep Docker Desktop running, and create a private
`~/.config/mortis/r2-readonly.env` (`chmod 600`) with `RESTIC_REPOSITORY`,
`AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` for the read-only token, plus a
password file `~/.config/mortis/restic-password` (`chmod 600`) holding the Restic
password from the password manager.

```sh
umask 077
set -a; . ~/.config/mortis/r2-readonly.env; set +a
export AWS_DEFAULT_REGION=auto RESTIC_PASSWORD_FILE=~/.config/mortis/restic-password
restic --no-lock cat config   # the "id" must equal the recorded R2 repository ID
restic --no-lock snapshots --host mortis-ai-production --tag mortis-ai-production,verified
SNAPSHOT=<full ID of the snapshot to drill>
DRILL=$(mktemp -d ~/mortis-drill.XXXXXXXX)
restic --no-lock dump "$SNAPSHOT" /var/lib/mortis-backup/work/bundle.tar > "$DRILL/bundle.tar"
tar -xOf "$DRILL/bundle.tar" metadata.json | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["postgres"]["repository_digests"])'
RESTORE_PG_IMAGE='pgvector/pgvector@sha256:<digest from the line above>'
docker pull "$RESTORE_PG_IMAGE"
python3 -I deploy/backup/restore-test.py --mac-docker-desktop \
  --bundle "$DRILL/bundle.tar" --output "$DRILL/extracted" \
  --postgres-image "$RESTORE_PG_IMAGE" --confirm-isolated-host "$(hostname)"
```

Run it from a checkout whose `restore-test.py` matches the snapshot's schema. The drill
verifies every checksum, extracts without following links, restores into a new
container with `--network none` and tmpfs storage, checks the exact Flyway history,
tables, columns, indexes, installation state, active administrator, workspace
ownership and every referenced portrait, chat image and gallery file, and writes
`extracted/restore-report.json` (counts only, no content). On Docker Desktop it touches
only the container it labeled itself and refuses to start while an earlier drill
container is left over; on Linux it still requires an empty daemon. When finished,
delete `$DRILL`: it contains the production `.env`, password hashes and conversations.

If media checks fail, the snapshot may reflect the live-copy race described above.
Do not approve retention on that result; drill another snapshot.

### Recording the drill and enabling retention

Retention deletes old snapshots, so it waits for a human attestation. After a passing
drill, create `/etc/mortis-backup/retention-approved.json` on the VPS, root-owned and not
group/world writable:

```json
{
  "isolated_restore_verified": true,
  "snapshot_id": "<64-hex local snapshot ID that was drilled>",
  "verified_at": "<UTC timestamp of the drill>"
}
```

```sh
/usr/local/bin/mortis-backup retention-preview
```

From then on each daily run applies `forget --prune` to both repositories after a
successful backup, keeping 7 daily, 4 weekly and 6 monthly `verified` snapshots
grouped by host and path. It first confirms that the newest success (at most two days
old) is present in each repository. Checkpoint snapshots are never selected. Restic
calendar buckets overlap, so the counts are not an exact age guarantee
([Restic 0.16.4 retention](https://restic.readthedocs.io/en/v0.16.4/060_forget.html)).
`retention-apply` runs the same step by hand. Remove the approval file to pause
deletion. A retention failure after a successful backup still fails the run and pings
`/fail`, while `last-success.json` keeps the new backup.

## Integrity checks

```sh
/usr/local/bin/mortis-backup check        # structure of both repositories
/usr/local/bin/mortis-backup check-full   # reads every pack from both (R2 egress is free)
```

Run `check-full` monthly alongside the drill. Neither command is part of the timer.

## Disaster recovery

1. Get the Restic password, the recorded repository IDs and an R2 token from the
   password manager. Losing the password makes every snapshot unusable.
2. Pick a snapshot from the local repository if the VPS survives, otherwise from R2,
   and run the restore drill on it first. Record the recovery point and any gap.
3. On a new host, review the recovered Compose file, Caddyfile and `.env` (`0600`).
   Set the image references from the recorded digests and decide on secret rotation.
   Do not overwrite configuration on a running production host.
4. Create a **new empty** PostgreSQL 17/pgvector database with the intended role and
   restore the dump with the drill's `pg_restore` flags. Do not run migrations over a
   restored database. Run the recorded backend image's `verify-release-schema` before
   allowing traffic.
5. With the backend stopped, copy the recovered `portraits/` (including
   `chat-images/`) into a **new empty** media volume and set UID/GID 10001, directories
   `0700`, files `0600` on that copy only.
6. Check counts, sign-in, conversations, portraits, chat images and gallery in isolation. Decide
   on session revocation and credential rotation, then switch DNS separately.

There is no automated in-place restore. Daily logical dumps give no point-in-time
recovery: up to a day of writes can be lost, more after failed runs.

## Migration checkpoints

`mortis-backup checkpoint`, run with the frontend and backend stopped, stores a
`checkpoint-verified`/`migration-checkpoint` snapshot in both repositories, outside
retention, and records it in `last-checkpoint.json`. Remove old checkpoints by hand.

The release tool's `--with-migrations` mode additionally restores each checkpoint on a
dedicated recovery VM over SSH (`verify-checkpoint.py`). No recovery VM is provisioned
and that verifier still reads the retired Storage Box repository, so that mode stops at
its recovery check. Until it is reworked, use the manual migration procedure in
[PRODUCTION_UPDATE.md](../PRODUCTION_UPDATE.md#release-with-database-migrations): stop
writers, take a checkpoint (`mortis-backup checkpoint` or a manual `pg_dump` and media
tar), drill it on the Mac, then run the candidate installer.

## Capacity and memory

`/etc/mortis-backup/policy.json` must be a root-owned regular file below trusted,
non-writable, non-symlink ancestors. Missing policy or placeholder/short/identical
repository IDs fail before any repository access. Defaults:

- `max_staging_bytes`: **4294967296 (4 GiB)**, split between root payload and deploy archive.
- `min_free_bytes`: **10737418240 (10 GiB)** free on the staging filesystem; values below 1 GiB are rejected.

Checks run before staging and around every write. Exceeding a limit stops the writer
and removes partial staging. The local repository shares the VPS disk; it stays small
for this workspace (tens of MB, deduplicated), but watch disk usage as media grows.
The service is bounded by `MemoryHigh=384M`, `MemoryMax=512M`, `MemorySwapMax=0`;
`pg_dump` runs inside the PostgreSQL container and is charged there. OOM is a failed
backup, not a reason to raise limits automatically.

## Failures, local checks and limits

SIGKILL, power loss or disk failure can bypass cleanup. A stale `/var/lib/mortis-backup/work`
makes the next run fail closed. After confirming no backup process is active, remove only
that directory and stale `capture-*` directories under `/var/lib/mortis-backup-root`.
Never clean up Docker volumes or Restic repositories broadly.

Failures print one JSON line with `program`, `stage`, `code` and optional
`subprocess_exit`. Stages cover policy, repository, collection, upload,
snapshot_verification, offsite, cleanup, success_record and retention; codes cover disk
reserve, staging size, subprocess failure, timeout, interruption and permissions.
`snapshot_uploaded` and `snapshot_copied` do not mean `backup_complete`. For a closer
look, rerun the failing Restic command in a private terminal, not the journal.

Offline repository checks (no Docker, database, network or Restic calls):

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -B -m unittest discover -s deploy/tests -p 'test_*.py'
git diff --check
```

They cover dump failure, partial Restic exits, snapshot and off-host verification,
locks, retention gates, the ping, environment parsing, symlink protection, archive
checksums/traversal and drill safeguards. They do not establish R2 access, production
permissions, run time or real restore success; those are first-run checks above.

## Explicit disposable integration acceptance

The real integration tests are opt-in, not part of normal CI or production backup.
No integration harness may run on the live VPS or shared development Docker daemon.

A small Restic 0.16.4 test can run in a disposable Ubuntu 24.04 container, as a
non-root user, with **no Docker socket, data volumes or credentials mounted**:

```sh
python3 -B deploy/tests/restic-fixture.py --confirm-local-fixture
```

It creates only temporary local repositories, backs up 16 MiB of random fixture
bytes, checks tag-promotion ID changes and exact snapshot identity, restores and
compares bytes, previews retention, copies the snapshot into a second repository
(the off-host stand-in) and checks that the copy keeps host, tags and path, then runs
full integrity checks on both. Two more snapshots on the same day then exercise the real
`forget --prune`. It reports peak child RSS. It does not test R2,
PostgreSQL, sudo or production sizing.

The implementation check on Ubuntu 24.04/Restic 0.16.4 passed under a 512 MiB
container limit with peak child RSS of 164,200,448 bytes (about 157 MiB). This is
a small-fixture process measurement, **not** the systemd service's aggregate
`MemoryPeak` or evidence that a production repository fits that limit.

For full acceptance, provision a separate disposable Ubuntu 24.04 VM with systemd,
cgroup v2, at least 8 GiB RAM, Docker Engine 29/Compose, Python 3.12, sudo and Restic
0.16.4. Require an empty Docker daemon (no containers or volumes), no `deploy`
account, no `/opt/mortis-ai`, no installed backup files and no production credentials.
Copy the reviewed repository source there. An administrator must independently
create a root-owned `0600` `/etc/mortis-backup-integration-approved.json` containing:

```json
{
  "purpose": "disposable-backup-test-vm",
  "hostname": "REPLACE_WITH_DISPOSABLE_HOSTNAME",
  "machine_id": "REPLACE_WITH_DISPOSABLE_ETC_MACHINE_ID",
  "allow_fixture_repository_init": true
}
```

Do not create this marker on production or a developer machine. The harness checks
it and rejects production/backup paths before Docker discovery or any mutation.
On that approved disposable VM only:

```sh
sudo python3 -I deploy/tests/backup-integration.py \
  --confirm-disposable-host "$(hostname)"
```

The harness creates a random `mortis-backup-it-*` Compose project, private local
Restic repository, test-only credentials and UID/GID-10001 portrait data. It installs
root-controlled test adapters to point the unchanged collector/runner logic at those
fixture identities. Nonsecret code is explicitly set to root-owned `0755/0644`
after applying the private `0077` umask. Its temporary parent is created under
root-controlled `/var/lib` with mode `0711`; credentials and payloads remain in
private `0700/0600` directories/files. Before starting the backup, a Python probe
running as `deploy` imports all three backup modules and verifies that code and
ancestor directories are traversable but not writable by that user.

The adapters retain the production exception guards and SIGINT/SIGTERM handlers.
Failures emit safe JSON to stderr, including collector `stage` and `code`, while
collector stdout remains the binary archive. Import/initialization failures before
the safety module loads report `preflight` / `validation_failed`. The runner forwards
allowlisted collector diagnostics; its `subprocess_exit` is the collector exit status,
not the exit status of a nested Docker or PostgreSQL command. Inventory validation
still reports a stage rather than an individual assertion. Do not enable raw exception,
environment or Docker-inspection logging to investigate failures. A diagnostic fix
does not establish that the original collection failure is resolved; a fresh approved
disposable acceptance run is still required, with no automatic retry.

It tests real sudo success for the no-argument collector and
denial for added arguments/general Docker commands; deploy never joins the Docker
group. It executes a real systemd backup under the memory limit. The exact transient
unit has a run-specific name and description; an existing unit is never reused.
The harness starts it without `--wait`, then polls for at most 1,800 seconds for
`active/exited`, `Result=success`, `ExecMainCode=1` (normal exit), and
`ExecMainStatus=0`, with no remaining processes. Failures, unexpected termination
and timeouts fail acceptance. It captures `MemoryPeak` before stopping the retained
unit. If the property is unsupported, the result explicitly reports
`memory_peak_bytes: null` and `memory_peak_supported: false`; that run does not
satisfy the memory-sizing acceptance gate. Individual systemctl queries also have
short timeouts. The transient unit has a 1,800-second start timeout, a 60-second
stop timeout and `KillMode=control-group`.

The harness restores the actual custom dump into a fresh network-isolated PostgreSQL
17/pgvector container, and checks real database/portrait preservation. Extraction is
performed as deploy. It uses the application's V1–V30 SQL with a synthetic migration
history fixture: **it does not validate Flyway checksums or the installer engine**.

Cleanup first stops the exact owned transient unit, including failure, timeout,
SIGINT and SIGTERM paths. It waits up to 90 seconds, verifying no main/control PID
and an empty or removed cgroup before deleting Docker fixtures or temporary files.
A second SIGINT/SIGTERM is ignored during this bounded cleanup. If ownership or
termination cannot be established, cleanup fails closed and retains the fixtures;
no successful acceptance result is emitted. Restore containers and Compose resources
are removed only after checking the current run's ownership labels. No global
Docker cleanup is used.

Offline regressions cover restrictive umask behavior, service completion/failure,
timeouts, ownership rejection, and cleanup ordering. A separate permission test
actually drops privileges and imports the modules; it runs only as root in Linux
(use a disposable container with no Docker socket or credentials) and is skipped
on ordinary developer/CI accounts. These tests do not start systemd or Docker.

Test accounts,
root-installed fixture adapters and policies remain for private inspection: destroy
the entire disposable VM afterward. SIGKILL, power loss, incomplete cleanup, and
interrupted runs require disposal of the whole disposable VPS; do not rerun the
harness on that host or reuse it for production. No R2 access is used.

The two local repositories (the second stands in for R2) are explicitly authorized
isolated fixtures, not production repositories. R2 connectivity, real host ownership/ACLs,
production-scale memory/disk sizing and the full application recovery smoke test
remain operator acceptance gates. Record actual integration results and measured
memory before changing the production recommendation to GO; mocked passes alone
are insufficient. The separate first production backup still requires approval.
