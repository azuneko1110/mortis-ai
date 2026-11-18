# Production backup and recovery

This is an operator-installed workflow, not a deployment hook. Nothing is enabled
by committing these files. Normal backups leave PostgreSQL and the application
running. Never run the production collector from a development/full-stack harness.

## Contents and consistency

`collect.py` runs as root through one argument-free sudo rule. It discovers exactly
one running container per production service using Compose labels, verifies the
database/portrait volume identities and backend database target, and records actual
running image IDs and repository digests. It never executes Compose, sources `.env`,
or accepts paths, Docker arguments, database targets or environment overrides.

It produces one uncompressed `bundle.tar` containing:

| Path                                              | Contents                                                                           |
| ------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `database.dump`                                   | PostgreSQL 17 custom-format logical dump (`pg_dump -Fc`)                           |
| `portraits/`                                      | Entire persistent portrait tree, including temporary/unreferenced files            |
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
restore drill checks all referenced portrait sizes and fails on missing/mismatched
images. For a strict rollback checkpoint, use a separately approved maintenance
window with writers stopped and the existing
[coordinated recovery procedure](../../backend/README.md#coordinated-backup-and-restore).
Do not describe online daily snapshots as equivalent to that checkpoint.

`backup.py` runs only as `deploy`. It verifies the existing repository ID prefix,
invokes the collector, sends the bundle to Restic, checks exit status **including
partial-backup exit codes**, and queries the exact returned snapshot ID. Only then
does it atomically update `/var/lib/mortis-backup/last-success.json`. Logs contain
fixed messages and snapshot IDs, never raw Docker/Restic/SQL output or payloads.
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
  No repository initialization is needed or allowed. Repository ID must start with
  `99aee5b309`; record its full ID independently before the first run.
- Sufficient disk for two simultaneous copies of the dump/portraits plus cache,
  and memory/IO headroom. Root staging and deploy staging are plaintext `0700/0600`;
  Restic encryption starts when writing the remote repository. Protect host disks
  and swap; deleting staging files is not guaranteed secure erasure.

From the reviewed repository checkout (not a downloaded unreviewed script):

```sh
sudo install -d -o root -g root -m 0755 /etc/mortis-backup /etc/mortis-backup/docker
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
`/usr/local/bin`, `/usr/local/sbin`, helper files and their ancestors are not writable
by `deploy`. Review `sudo -l -U deploy` for existing broader privileges. The added
rule authorizes only the collector **with no arguments**; it grants no Docker,
shell, tar, copy, arbitrary script or restore command. Python runs in isolated mode
(`-I`) so user imports/environment cannot alter the root helper. This rule still
grants read access to all backed-up application secrets; protect the deploy account.

Do not add `NoNewPrivileges=true` to this service: it would disable its necessary
sudo transition. The collector has no Restic password or SSH key in its input
environment. Restic, repository pruning and SSH always run as `deploy`, never root.
No passwordless sudo permission for starting/stopping services is added.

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

Complete the isolated restore drill below and record its snapshot ID/results. Then:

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
sudo python3 -I deploy/backup/restore-test.py \
  --bundle "$RECOVERY_DIR/bundle.tar" \
  --output "$RECOVERY_DIR/extracted" \
  --postgres-image "$RESTORE_PG_IMAGE" \
  --confirm-isolated-host "$(hostname)"
```

The script refuses an existing output directory or production paths. It validates
archive paths/types and all checksums, then creates a uniquely labeled container
with `--network none`, no published ports, and only tmpfs database storage. Trust
authentication applies only inside this isolated container; production authentication
is not changed. No production `.env` is sourced. No installer/Flyway migration runs.
The image must already be present and match a PostgreSQL digest in the archive.

It runs `pg_restore --exit-on-error --single-transaction --no-owner --no-privileges`
into the new database, checks V1–V15 success, COMPLETE installation, an ACTIVE ADMIN,
workspace ownership validation, example-dialogue schema, aggregate data counts,
and every database-referenced portrait's presence/size. Review the private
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
   a restored V15 database. Run the recorded backend image's `verify-schema` before
   allowing traffic; investigate any checksum/constraint mismatch rather than repair.
5. Copy recovered `portraits/` into a **new empty** portrait volume while the new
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
Inspect the systemd failure and verify configuration/identities first; raw debug
output, if essential, belongs in a private operator session, not the journal.

Safe repository checks (no Docker, database, SSH or Restic calls):

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -B deploy/tests/test_backup.py
git diff --check
# On Ubuntu, validate units/sudoers before installation as described above.
```

Tests default-deny subprocess execution and use temporary fixtures/mocks for dump
failure, Restic partial failure, snapshot verification, locks, retention gates,
symlink protection, archive checksums/traversal, and isolated recovery safeguards.
No Restic repository is initialized by tests. They do not establish real Storage Box
access, production permissions, backup duration, or actual restore success. Those
remain explicit first-run/operator acceptance checks.

The bundle format favors a small, auditable privilege boundary over per-file Restic
browsing. Restic can deduplicate chunks, but changed compressed dumps may still add
substantial data. No backup auto-retry or automatic security weakening is included.
Source: [Restic JSON scripting contract](https://restic.readthedocs.io/en/v0.16.4/075_scripting.html).
