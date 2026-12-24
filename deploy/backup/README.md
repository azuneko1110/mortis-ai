# Production backup and recovery

Operators install these tools on the VPS. Scheduled backups leave PostgreSQL
and the application running. Migration releases request a coordinated checkpoint
with application writers stopped.

For V19 collector bundles use the complete recovery tooling checkout at `7648595500038ee68de16ed6757646d1392e5817`. For V20 bundles use the reviewed V20 tooling including the physical scene-index check. For V21 bundles use the V21 tooling, which also checks the romance columns, for V22 bundles the V22 tooling, which also checks the romance events table, for V23 bundles the V23 tooling, which also checks the romance style column, and for V24 bundles the V24 tooling, which also checks the chat image tables. For V25 bundles use the V25 tooling with index checks. For V26 bundles use the current drill, which also checks that the retired event tables are gone. Select by backup schema and retain each revision independently. See the [manual migration and checkpoint procedure](../PRODUCTION_UPDATE.md#manual-v19-to-v20-maintenance-window).

**Schema coverage.** The [isolated restore drill](restore-test.py) runs `pg_restore`
into an empty test database, then requires the successful Flyway history to be exactly
V1–V26 in order and checks application tables and columns, including the romance columns added in V21, the romance events
table added in V22, the romance style column added in V23 and the chat image tables added in V24. V25 adds the search, navigation and cleanup indexes. V26 drops the retired character event tables (progress, invitations and scenes), so the drill requires them to be absent. A backup from any other
schema version fails the drill. When a backend migration is added, update
`SCHEMA_VERSION` and the schema checks in `restore-test.py`; `deploy/tests/test_backup.py`
fails until they match the backend's migrations.

Full application recovery also requires the matching backend’s schema and
startup checks and a smoke test of authentication, data, and portraits with the
recorded application images.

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
| `portraits/`                                      | Entire media volume, including `chat-images/`, pending uploads and unreferenced files |
| `deployment/compose.yaml`, `deployment/Caddyfile` | Deployment configuration                                                           |
| `deployment/.env`                                 | Private runtime configuration, including secrets                                   |
| `metadata.json`                                   | Collection times, container/image identities, actual deployed digests, limitations |
| `checksums.json`                                  | SHA256 of every payload file                                                       |

The dump includes users, password hashes, JDBC sessions and private conversations.
Treat the entire archive as sensitive. The collector validates the dump header and
`pg_restore --list`; this is **not** a full restore test. Files are copied without
following symlinks; unexpected file types, source read errors and detected changes
during a file copy fail the run. No source ownership or permissions are changed.

PostgreSQL provides a consistent SQL snapshot while normal reads/writes continue.
The later portrait copy is **not atomic with that snapshot**. In particular,
`PortraitStore` retires replaced/deleted keys and `PortraitCleanupListener` may
delete their files immediately after commit. A dump can reference an old image
which is deleted before copying. Concurrent uploads can also cause a detected copy
failure or leave extra files. The job never pauses uploads, stops services or holds
application write locks. Schedule away from maintenance/DDL/deployment; dump lock
acquisition has a 30-second limit. See [PostgreSQL 17 pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html).

Consequently, a successful backup means the payload was collected and a remote
snapshot confirmed, not that DB/files form an exact common point in time. The
restore drill checks referenced portraits, chat originals and their recorded thumbnails.
An upload or cleanup between the SQL snapshot and file copy can also affect chat images.
For a strict rollback checkpoint, use a separately approved maintenance
window with writers stopped and the existing
[coordinated recovery procedure](../../backend/README.md#coordinated-backup-and-restore).
Do not describe online daily snapshots as equivalent to that checkpoint.

`backup.py` runs only as `deploy`. It verifies the independently provisioned full repository ID,
invokes the collector, sends the bundle to Restic, checks exit status **including
partial-backup exit codes**, and queries the exact returned snapshot ID. Only then
does it report `snapshot_uploaded` (not job success). Required plaintext/output cleanup
then completes before `/var/lib/mortis-backup/last-success.json` is atomically replaced
and `backup_complete` is logged. Cleanup failure or interruption keeps the previous
success record and exits nonzero. Logs contain structured stage/code fields and
snapshot IDs, never raw Docker/Restic/SQL output, exception strings or payloads.
New snapshots start with a `candidate` tag; only a zero-exit backup and matching
remote snapshot are promoted to `verified`. Promotion changes Restic's snapshot ID,
so the success record uses the final ID. Unverified/partial candidates are excluded
from normal retention and require separate operator investigation; they may consume
space after failed runs. `verified` means transport completeness, not a restore drill.
Both programs have nonblocking locks. All normal failure/signal paths remove their
temporary payloads; a failed job never advances the success record.

Restic uses the stable host/tag `mortis-ai-production`, a unique UTC/run UUID tag,
and a stable bundle path for useful history/deduplication. It runs with a fresh,
allowlisted environment. The existing environment file is parsed as data, not shell
code; only `RESTIC_REPOSITORY` and `RESTIC_PASSWORD_FILE` are accepted (optional
`export` and literal quotes). No variable expansion or shell expressions are accepted.

Not included: live PostgreSQL data files, global PostgreSQL roles/tablespaces,
Caddy certificate volumes, SSH private keys, Restic encryption password, Docker
credentials, logs, or image layers. Recreate the DB role during disaster recovery;
restore uses `--no-owner --no-privileges`. Caddy can obtain fresh certificates, but
issuance depends on DNS, ACME availability and rate limits. Preserve any additional
ACME recovery material separately if required. Keep release digests pullable in GHCR;
a digest record does not preserve a deleted registry image.

## Migration checkpoints

The release tool runs `mortis-backup checkpoint` after stopping the frontend and backend. The collector checks their stopped state and container timestamps before and after capture. Restic keeps these snapshots under the `checkpoint-verified` and `migration-checkpoint` tags, outside routine backup retention. Keep the snapshot ID in the release record for recovery and manage its retention explicitly.

For the automated restore gate, prepare the dedicated Linux recovery VM described under [isolated restore drill](#isolated-restore-drill). Use the recovery user's configured Storage Box SSH alias with strict host-key checking, its private Restic password at `/secure/recovery/restic-password`, and the independently verified 64-character repository ID in `/etc/mortis-recovery/repository-id`. The recovery user needs its existing noninteractive Docker authorization for the full drill. The daemon must be empty and able to pull the recorded PostgreSQL image by digest.

Install `verify-checkpoint.py` at `/usr/local/lib/mortis-recovery/verify-checkpoint.py`. For each supported **source** schema, install that version's reviewed `restore-test.py` under `/usr/local/lib/mortis-recovery/V<version>/restore-test.py`. Keep those files and the repository ID administrator-owned. Configure the production deploy user's SSH alias `mortis-recovery` with a dedicated key and pinned host key. Restrict that key on the recovery VM using this authorized_keys prefix:

```text
restrict,command="/usr/bin/python3 -I /usr/local/lib/mortis-recovery/verify-checkpoint.py"
```

The command accepts a schema version and optional snapshot ID on stdin. For a snapshot it downloads the confirmed checkpoint, runs the source-version restore drill, and reports the full ID only after database and portrait verification. The recovered files live in a private temporary directory for the duration of the drill. Reinstall the updated production collector, wrapper and sudoers rule using the commands below before selecting a migration release.

## Installation on the VPS (manual approval required)

Run these commands only after reviewing the scripts on the target server. They are
not part of local validation and have not been executed by this implementation.

Prerequisites:

- Ubuntu Python 3.12 at `/usr/bin/python3`, Docker at `/usr/bin/docker`, sudo,
  systemd and Restic **0.16.4** at `/usr/bin/restic`; executables root-owned.
- Deployment at `/opt/mortis-ai/deploy`, Compose project `mortis-ai-production`.
  Rootful Docker's socket is `/var/run/docker.sock`; local named volumes are under
  `/var/lib/docker/volumes`. Custom Docker roots, bind/NFS volumes, extra replicas,
  missing repository digests, alternate datasource overrides or published SQL ports
  deliberately fail preflight. Review the collector before supporting another layout.
- `deploy` account/group exists. Do **not** add it to the Docker group.
- `/opt/mortis-ai/deploy/.env` is a regular, nonsymlink `0600` file.
- The container's existing local Unix-socket authentication permits `POSTGRES_USER`
  to dump `POSTGRES_DB` noninteractively. The collector supplies no DB password and
  does not change `pg_hba.conf`; if local authentication differs, fail and review a
  protected credential mechanism instead of weakening authentication.
- Existing `/home/deploy/.config/restic/mortis.env` and
  `/etc/mortis-backup/restic-password` remain `deploy`-owned `0600`; do not overwrite
  their contents. The environment file must name exactly
  `sftp:mortis-storagebox:/home/mortis-ai-production` and the password path above.
- Existing `mortis-storagebox` SSH alias resolves to `u722433.your-storagebox.de`,
  user `u722433`, port `23`. Verify its host key independently and retain the entry
  in `deploy`'s known_hosts. The wrapper explicitly enables batch mode, strict host
  checking, port 23 and `/home/deploy/.ssh/mortis_storagebox_ed25519`. SSH config,
  key and parent directories must have appropriate private ownership/permissions.
  No production repository initialization is needed or allowed. Provision the complete
  64-hex repository ID from an independently verified operator record into the
  root-controlled policy below. The previous `99aee5b309` prefix is insufficient;
  do not automatically populate policy from whichever repository answers first.
- Sufficient disk for two simultaneous copies of the dump/portraits,
  and memory/IO headroom. Restic runs with `--no-cache` to avoid unbounded cache growth. Root staging and deploy staging are plaintext `0700/0600`;
  Restic encryption starts when writing the remote repository. Protect host disks
  and swap; deleting staging files is not guaranteed secure erasure.

From the reviewed repository checkout (not a downloaded unreviewed script):

```sh
sudo install -d -o root -g root -m 0755 /etc/mortis-backup /etc/mortis-backup/docker
sudo install -d -o root -g root -m 0755 /usr/local/lib/mortis-backup
sudo install -o root -g root -m 0644 deploy/backup/safety.py /usr/local/lib/mortis-backup/safety.py
# First installation only: never overwrite an existing reviewed policy.
if sudo test ! -e /etc/mortis-backup/policy.json && sudo test ! -L /etc/mortis-backup/policy.json; then
  sudo install -o root -g root -m 0644 deploy/backup/policy.example.json /etc/mortis-backup/policy.json
fi
# Replace the placeholder ID from an independently verified record, not automatic discovery.
sudoedit /etc/mortis-backup/policy.json
sudo install -d -o root -g root -m 0700 /var/lib/mortis-backup-root
sudo install -d -o deploy -g deploy -m 0700 /var/lib/mortis-backup
sudo install -o root -g root -m 0755 deploy/backup/collect.py /usr/local/sbin/mortis-backup-collect
sudo install -o root -g root -m 0755 deploy/backup/backup.py /usr/local/bin/mortis-backup
sudo visudo -cf deploy/backup/mortis-backup.sudoers
sudo install -o root -g root -m 0440 deploy/backup/mortis-backup.sudoers /etc/sudoers.d/mortis-backup
sudo visudo -c
sudo install -o root -g root -m 0644 deploy/backup/mortis-backup.service /etc/systemd/system/mortis-backup.service
sudo install -o root -g root -m 0644 deploy/backup/mortis-backup.timer /etc/systemd/system/mortis-backup.timer
sudo systemd-analyze verify /etc/systemd/system/mortis-backup.service /etc/systemd/system/mortis-backup.timer
sudo systemctl daemon-reload
```

Keep `/etc/mortis-backup/docker` empty and root-controlled: the collector needs no
registry credentials and always uses the fixed local Docker socket. Audit that
`/usr/local/bin`, `/usr/local/sbin`, `/usr/local/lib/mortis-backup`, Python system
import directories, helper/module files, policy and their ancestors are not writable
by `deploy`. Review `sudo -l -U deploy` for existing broader privileges. The added
rule authorizes only the collector with no arguments or the fixed `--checkpoint` argument; it grants no Docker,
shell, tar, copy, arbitrary script or restore command. Python runs in isolated mode
(`-I`) so user imports/environment cannot alter the root helper. The shared module
is loaded only from its fixed installation path after root ownership, symlink and
write-permission checks on the file and every ancestor; policy is checked likewise. This rule still
grants read access to all backed-up application secrets; protect the deploy account.

Do not add `NoNewPrivileges=true` to this service: it would disable its necessary
sudo transition. The collector has no Restic password or SSH key in its input
environment. Restic, repository pruning and SSH always run as `deploy`, never root.
No passwordless sudo permission for starting/stopping services is added.

## Capacity policy and memory limits

`/etc/mortis-backup/policy.json` must be a root-owned regular file below trusted,
non-writable, nonsymlink ancestors. Missing policy or a placeholder/short repository
ID fails before repository access. No environment/CLI policy override is supported.
The example defines:

- `max_staging_bytes`: **4294967296 (4 GiB)**, split equally between root payload
  and deploy archive. Each is capped at 2 GiB; archive overhead means a payload
  close to 2 GiB may not fit. Configure larger limits only after capacity review.
- `min_free_bytes`: **10737418240 (10 GiB)**, suitable as a conservative reserve
  on the approximately 75 GB VPS filesystem. Values below 1 GiB are rejected.
- `expected_repository_id`: the exact independently verified 64-hex ID.

Checks run before staging, before/after each at-most-1-MiB write, while streaming
`pg_dump` and the collector, during portrait/configuration copies and while emitting
archive blocks. Declared oversized source files are refused before copying. A
10,000-entry ceiling bounds file/directory bookkeeping. Exceeding a limit stops the
writer, terminates its local subprocess where applicable and removes partial staging;
no upload/job success is recorded. Stale root `capture-*` or deploy `work/` staging
fails closed pending operator cleanup. Do not change policy while a job is running.

The 4 GiB limit is a payload-byte budget, not a filesystem quota: allocation metadata,
up to 16 MiB of bounded command output and small control files are additional. A
1 MiB allocation margin is reserved at each check. These checks limit this job's
writes but **cannot guarantee free space against concurrent PostgreSQL/other writers**
between a check and a write. For hard capacity isolation, place BOTH staging
locations on dedicated bounded filesystems or apply administrator-managed quotas;
ensure their combined allocation cannot exhaust the Docker filesystem. Do not use
large tmpfs staging on this 4 GB RAM VPS. Monitor filesystem/inode pressure, and keep
PostgreSQL's disk reserve independently protected. Timeout does not guarantee remote
Docker-exec or provider work has stopped; no application restart is attempted.

The service uses `MemoryHigh=384M`, `MemoryMax=512M`, `MemorySwapMax=0`. These bound
the backup service cgroup; the `pg_dump` process executed by Docker is charged to the
PostgreSQL container instead, whose existing limit is unchanged. Restic indexes and
compression can exceed small-fixture memory demand. Treat these as conservative
initial limits, not proven production sizing. The Restic-only fixture below runs
under a 512 MiB container limit and reports peak child RSS. The full VM integration
harness records actual systemd `MemoryPeak`; review that measurement and then the
approved first-production-run peak before accepting capacity. OOM is a failed backup,
not permission to raise limits automatically. SIGKILL can leave private staging.

## First backup and enabling the timer

Before running: save the Restic password and an independent Storage Box access
recovery method in an offline/password-manager location. Neither credential's only
copy may live inside this repository. Confirm the expected repository, SSH host key,
permissions, volumes, free space and deployed image digests privately. Do not print
`.env`, `docker inspect` environments, or expanded `docker compose config` to logs.

On the production VPS, after explicit operator approval:

```sh
sudo systemctl start mortis-backup.service
sudo systemctl show mortis-backup.service -p Result -p ExecMainStatus
sudo journalctl -u mortis-backup.service --since today --no-pager
sudo -u deploy cat /var/lib/mortis-backup/last-success.json
sudo -u deploy /usr/local/bin/mortis-backup check
sudo -u deploy /usr/local/bin/mortis-backup retention-preview
```

Require `Result=success`, `ExecMainStatus=0`, a new timestamp and full snapshot ID.
An old `last-success.json` does not mean the latest attempt succeeded. Confirm both
staging directories are cleared of payloads. Do not run the collector directly to
the terminal: its stdout is a private archive. Do not enable destructive retention.

Complete the isolated restore drill below and record its snapshot ID/results.
Enable the timer only after acceptance:

```sh
sudo systemctl enable --now mortis-backup.timer
sudo systemctl list-timers mortis-backup.timer
```

The timer runs daily at 03:00 UTC plus up to 45 minutes randomized delay, with
missed-run catch-up. It never restarts or reboots application services. Add external
monitoring for service failure, disk pressure and a last successful backup older
than 26 hours. No email/webhook credential or alert service is bundled. Review
resource impact on CPX22 during the first run; nice/IO priority do not reserve IO
capacity and the container's `pg_dump` still uses PostgreSQL container resources.

## Isolated restore drill

Use a separate trusted Linux recovery VM with an **empty Docker daemon** (no
containers, including stopped ones, and no volumes), no production network access,
and adequate disk/RAM. The supplied drill uses up to 4 GiB tmpfs/5 GiB container
memory; use an 8 GiB or larger test host. Larger databases require a reviewed sizing
change. Never run it on the live VPS or development Docker daemon.

Provision Restic 0.16.4, Python 3.12 and Docker there. Transfer the SSH access and
Restic password through a separate secure channel. Use strict known-host checking
and the same SSH alias/port. These recovery credentials must not be committed or
copied into the recovered application's runtime environment.

As an ordinary recovery user, with a private password file at the path below:

```sh
umask 077
export RESTIC_REPOSITORY='sftp:mortis-storagebox:/home/mortis-ai-production'
export RESTIC_PASSWORD_FILE='/secure/recovery/restic-password'
# Set the exact full snapshot ID from a verified backup; never use "latest" blindly.
SNAPSHOT='REPLACE_WITH_FULL_SNAPSHOT_ID'
RECOVERY_DIR=$(mktemp -d "$HOME/mortis-recovery.XXXXXXXX")
# Inspect repository identity and selected snapshot privately first.
restic cat config
restic snapshots --json "$SNAPSHOT"
if restic dump "$SNAPSHOT" /var/lib/mortis-backup/work/bundle.tar > "$RECOVERY_DIR/bundle.tar.partial"; then
  mv "$RECOVERY_DIR/bundle.tar.partial" "$RECOVERY_DIR/bundle.tar"
else
  rm -f "$RECOVERY_DIR/bundle.tar.partial"
  echo 'Download failed; stop here.' >&2
fi
```

Ensure the full repository ID matches the independently recorded ID, not just its
prefix, and the snapshot has the expected host/tag/path. Do not continue on failure.
The password file must be private; never pass its contents in arguments. The SSH
alias must enforce batch mode/strict host key checking for these manual commands.
Restic downloads are read-only to the repository apart from its normal lock handling.

Read **only** `metadata.json` from the bundle to select the exact PostgreSQL image:

```sh
tar -xOf "$RECOVERY_DIR/bundle.tar" metadata.json
RESTORE_PG_IMAGE='pgvector/pgvector@sha256:REPLACE_WITH_RECORDED_DIGEST'
sudo docker pull "$RESTORE_PG_IMAGE"
sudo -v  # Existing administrator authorization for Docker actions; no new sudoers grant.
python3 -I deploy/backup/restore-test.py \
  --bundle "$RECOVERY_DIR/bundle.tar" \
  --output "$RECOVERY_DIR/extracted" \
  --postgres-image "$RESTORE_PG_IMAGE" \
  --confirm-isolated-host "$(hostname)"
```

Run the script as the ordinary recovery user: it rejects UID 0. Only Docker actions
use `sudo -n /usr/bin/docker` under the operator's existing, authenticated sudo
policy. No Docker-group membership or passwordless Docker rule is added. Keep the
recovery parent user-owned `0700`; extraction opens each ancestor without following
symlinks and creates files relative to an anchored directory descriptor. Renaming
or replacing the output path cannot redirect writes. The script refuses an existing
output directory or production paths. It validates
archive paths/types and all checksums, then creates a uniquely labeled container
with `--network none`, no published ports, and only tmpfs database storage. Trust
authentication applies only inside this isolated container; production authentication
is not changed. No production `.env` is sourced. No installer/Flyway migration runs.
The image must already be present and match a PostgreSQL digest in the archive.
Readiness requires container-local TCP plus a successful query of `mortis_restore`;
the temporary socket-only initialization server cannot pass. Startup timeout, stopped
containers and OOM fail the drill. No ports are published. If sudo authorization
expires during a long drill, the command fails rather than prompting or broadening
privileges; reauthorize and inspect the uniquely labeled test container for cleanup.

It runs `pg_restore --exit-on-error --single-transaction --no-owner --no-privileges`
into the new database, checks V1–V26 success, the progression tables and columns, COMPLETE installation, an ACTIVE ADMIN,
workspace ownership validation, example-dialogue schema, aggregate data counts,
and the presence and size of every referenced portrait, chat original and recorded thumbnail. Review the private
`extracted/restore-report.json` and counts against expectations; no messages,
password hashes or sessions are printed. This checks data/schema, not the full
backend's Flyway checksum/startup/UI behavior. A separate isolated application smoke
test with the recorded backend/frontend digests and fake/no providers remains useful.

Only the container created by this invocation is removed, after checking its full
ID, ownership label, network and mounts. The extracted configuration, portraits,
dump and report remain private for inspection; remove that explicitly identified
recovery directory when finished. Do not start the extracted production Compose
file on the test host. Database contents can execute functions during restore;
only restore trusted backups on the isolated VM.

If portrait checks fail, the archive may reflect the documented live-copy race.
Do not approve retention/recovery on that result. Preserve the snapshot, investigate
privately, and perform another drill against a verified backup, preferably captured
without concurrent portrait changes. Do not silently delete portrait rows to pass.

## Disaster recovery after a successful drill

1. Recover the repository password and Storage Box access independently. Loss of the
   encryption password makes these snapshots unusable; losing the VPS must not lose
   the only SSH access path. Maintain account/2FA recovery and revocation procedures.
2. Restore and verify the chosen snapshot on an isolated host as above before any
   production cutover. Record recovery point age and any missing data explicitly.
3. On a newly provisioned replacement host, privately review recovered Compose,
   Caddyfile and `.env` (`0600`). Set frontend/backend image references from recorded
   repository digests; review DB/domain settings, registry pull access and secret
   rotation. Do not overwrite or source configuration on a running production host.
4. Create a **new empty** PostgreSQL 17/pgvector volume/database with the intended DB
   role. Restore the validated dump with the same `pg_restore` flags used in the
   drill, targeting only that new container. Do not bootstrap or run migrations over
   a restored database. Run the recorded backend image's `verify-schema` before
   allowing traffic; investigate any checksum/constraint mismatch rather than repair.
5. Copy recovered `portraits/`, including its `chat-images/` subdirectory, into a **new empty** portrait volume while the new
   backend is stopped. On this new copy only, set UID/GID 10001, directories `0700`
   and files `0600`. Do not change the live source volume. Preserve unreferenced files
   until verification; never start cleanup to conceal missing referenced images.
6. Verify counts, ownership, portraits and authentication in isolation. Recovered
   JDBC sessions and provider credentials are sensitive; explicitly decide session
   revocation/credential rotation as part of the incident plan. Reissue Caddy TLS
   state if necessary. Only then approve DNS/traffic cutover separately.

No automated in-place production restore, volume replacement or DNS change is
provided. Keep the old environment intact until recovery acceptance and rollback
decisions are complete. Daily logical dumps provide neither PITR/WAL recovery nor
zero data loss; nominal recovery-point loss can approach a day and grows on failures.

## Retention and integrity

The daily service **never** runs forget/prune. Preview implements 7 daily, 4 weekly
and 3 monthly snapshots, scoped to the production host and `mortis-ai-production`
plus `verified` tags, grouped by `host,paths`.
Unique run tags are deliberately excluded from grouping. Calendar buckets overlap;
these counts are not a guarantee of 14 distinct snapshots or exact elapsed-day age.
See [Restic 0.16.4 retention](https://restic.readthedocs.io/en/v0.16.4/060_forget.html).

Only after a successful backup **and isolated restore**, an administrator may
manually create `/etc/mortis-backup/retention-approved.json`, root-owned and not
group/world writable, recording:

```json
{
  "isolated_restore_verified": true,
  "snapshot_id": "REPLACE_WITH_64_HEX_TESTED_SNAPSHOT_ID",
  "verified_at": "REPLACE_WITH_RESTORE_VERIFICATION_UTC_TIMESTAMP"
}
```

This is a human attestation; the script cannot prove that someone actually performed
the drill. Do not install a preapproved marker. Preview first, then explicitly run:

```sh
sudo -u deploy /usr/local/bin/mortis-backup retention-preview
# Destructive: only after approval and review of the preview.
sudo -u deploy /usr/local/bin/mortis-backup retention-apply
sudo -u deploy /usr/local/bin/mortis-backup check
```

Apply requires the approval, a successful backup less than two days old, and its
matching remote snapshot. It runs forget, then prune; it remains manual even after
approval. Prune can remove unreferenced repository data globally, so keep this
repository dedicated to Mortis backups. A separate manual deletion in Restic can
bypass this wrapper: deploy's repository credentials are not append-only protection.

Run `mortis-backup check` weekly (repository structure/metadata) and
`mortis-backup check-full` monthly (`restic check --read-data`, reads all data).
Both use the same lock. Schedule outside backup/prune windows and monitor timeout,
bandwidth and repository growth. Repeat isolated restore drills regularly and after
schema/backup changes. Integrity checks alone are not restore tests. Do not run
`restic unlock` unless you have established that no process owns the lock.

## Failures, local checks and limits

SIGKILL, host power loss or disk failure can bypass cleanup. Stale deploy `work/`
causes the next run to fail closed, rather than delete unknown files. An administrator
must confirm no collector/backup process is active, then inspect and remove only
stale `capture-*` directories under `/var/lib/mortis-backup-root` and the exact
`/var/lib/mortis-backup/work` directory. Never use a broad `/tmp`, Docker-volume or
Restic-repository cleanup. Filesystem permissions still protect interrupted staging.
Inspect structured `program`, `stage`, `code` and optional `subprocess_exit` fields.
Stages identify policy/repository, dump, portraits, archive, upload, verification and
cleanup failures. Codes distinguish disk reserve, staging size, subprocess failure,
timeout, interruption and permissions. The collector's allowlisted diagnostic is
propagated without arbitrary sudo/subprocess text. Verify configuration/identities
first; raw debug output, if essential, belongs in a private operator session, not
the journal. `snapshot_uploaded` explicitly does not mean `backup_complete`.

Safe repository checks (no Docker, database, SSH or Restic calls):

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -B -m unittest discover -s deploy/tests -p 'test_*.py'
git diff --check
# On Ubuntu, validate units/sudoers before installation as described above.
```

The existing frontend CI workflow now runs the offline deployment tests. Tests
default-deny service subprocess execution and use temporary fixtures/mocks for dump
failure, Restic partial failure, snapshot verification, locks, retention gates,
symlink protection, archive checksums/traversal, and isolated recovery safeguards.
No Restic repository is initialized by these offline tests. They do not establish real Storage Box
access, production permissions, backup duration, or actual restore success. Those
remain explicit first-run/operator acceptance checks.

The bundle format favors a small, auditable privilege boundary over per-file Restic
browsing. Restic can deduplicate chunks, but changed compressed dumps may still add
substantial data. No backup auto-retry or automatic security weakening is included.
Source: [Restic JSON scripting contract](https://restic.readthedocs.io/en/v0.16.4/075_scripting.html).

## Explicit disposable integration acceptance

The real integration tests are opt-in, not part of normal CI or production backup.
No integration harness may run on the live VPS or shared development Docker daemon.

A small Restic 0.16.4 test can run in a disposable Ubuntu 24.04 container, as a
non-root user, with **no Docker socket, data volumes or credentials mounted**:

```sh
python3 -B deploy/tests/restic-fixture.py --confirm-local-fixture
```

It creates only a temporary local repository, backs up 16 MiB of random fixture
bytes, checks tag-promotion ID changes and exact snapshot identity, restores and
compares bytes, previews retention, and runs a full integrity check. It reports peak
child RSS. It does not test SFTP, PostgreSQL, sudo or production sizing.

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
performed as deploy. It uses the application's V1–V26 SQL with a synthetic migration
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
harness on that host or reuse it for production. No Storage Box access is used.

The local repository is an explicitly authorized isolated fixture, not a second
production repository. SFTP/Storage Box connectivity, real host ownership/ACLs,
production-scale memory/disk sizing and the full application recovery smoke test
remain operator acceptance gates. Record actual integration results and measured
memory before changing the production recommendation to GO; mocked passes alone
are insufficient. The separate first production backup still requires approval.
