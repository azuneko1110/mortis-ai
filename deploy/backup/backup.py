#!/usr/bin/python3 -I
"""Deploy-user Restic orchestration: local repository first, then an R2 copy.

No shell sourcing, credentials or raw logs."""

import datetime
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import pwd
import re
import shutil
import signal
import stat
import subprocess
import sys
import urllib.request
import uuid

STATE = Path("/var/lib/mortis-backup")
OFFSITE_ENV = Path("/home/deploy/.config/restic/mortis-offsite.env")
PASSWORD = Path("/etc/mortis-backup/restic-password")
APPROVAL = Path("/etc/mortis-backup/retention-approved.json")
LOCAL_REPOSITORY = Path("/var/backups/mortis/restic")
# Cloudflare R2 S3 endpoint: 32-hex account ID, one bucket and an optional prefix.
OFFSITE_PATTERN = r"s3:https://[0-9a-f]{32}\.r2\.cloudflarestorage\.com/[a-z0-9][a-z0-9-]{1,61}[a-z0-9](/[A-Za-z0-9._-]+)?"
ACCESS_KEY_PATTERN = r"[A-Za-z0-9]{20,128}"
# healthchecks.io ping URL (UUID form). Other hosts are refused: no arbitrary egress.
PING_PATTERN = r"https://hc-ping\.com/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
OFFSITE_KEYS = ("RESTIC_REPOSITORY", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY")
KEEP = ("--keep-daily", "7", "--keep-weekly", "4", "--keep-monthly", "6")
HOST = "mortis-ai-production"
TAG = "mortis-ai-production"
COLLECTOR = "/usr/local/sbin/mortis-backup-collect"
RESTIC = "/usr/bin/restic"
SAFETY = None
POLICY = None
PING_URL = None


def load_safety():
    path = Path("/usr/local/lib/mortis-backup/safety.py")
    for node in (path, *path.parents):
        info = node.lstat()
        require(info.st_uid == 0 and not info.st_mode & 0o022 and not stat.S_ISLNK(info.st_mode))
    spec = importlib.util.spec_from_file_location("mortis_backup_safety", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def require(condition):
    if not condition:
        raise RuntimeError("Safety check failed")


def private_file(path, uid):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == uid and stat.S_IMODE(info.st_mode) == 0o600)


def private_directory(path, uid):
    info = path.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == uid and stat.S_IMODE(info.st_mode) == 0o700)


def parse_env_file(path, allowed):
    values = {}
    # Accept ordinary KEY=value / export KEY=value, never execute shell expressions.
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:]
        key, separator, value = line.partition("=")
        require(separator and key in allowed and key not in values)
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        require(value and not any(c in value for c in "$`\\ \t"))
        values[key] = value
    return values


def environment():
    """Return {"local": env, "offsite": env, "copy": env} for fresh allowlisted Restic runs."""
    global PING_URL
    account = pwd.getpwnam("deploy")
    require(os.geteuid() == account.pw_uid and os.geteuid() != 0)
    private_file(OFFSITE_ENV, account.pw_uid)
    private_file(PASSWORD, account.pw_uid)
    private_directory(LOCAL_REPOSITORY, account.pw_uid)
    values = parse_env_file(OFFSITE_ENV, (*OFFSITE_KEYS, "MORTIS_HEALTHCHECK_URL"))
    require(all(key in values for key in OFFSITE_KEYS))
    require(re.fullmatch(OFFSITE_PATTERN, values["RESTIC_REPOSITORY"]))
    require(re.fullmatch(ACCESS_KEY_PATTERN, values["AWS_ACCESS_KEY_ID"])
            and re.fullmatch(ACCESS_KEY_PATTERN, values["AWS_SECRET_ACCESS_KEY"]))
    ping = values.get("MORTIS_HEALTHCHECK_URL")
    require(ping is None or re.fullmatch(PING_PATTERN, ping))
    PING_URL = ping
    base = {"HOME": "/home/deploy", "USER": "deploy", "LOGNAME": "deploy", "PATH": "/usr/bin:/bin",
            "LANG": "C.UTF-8", "RESTIC_PASSWORD_FILE": str(PASSWORD)}
    local = {**base, "RESTIC_REPOSITORY": str(LOCAL_REPOSITORY)}
    offsite = {**base, "RESTIC_REPOSITORY": values["RESTIC_REPOSITORY"], "AWS_DEFAULT_REGION": "auto",
               "AWS_ACCESS_KEY_ID": values["AWS_ACCESS_KEY_ID"],
               "AWS_SECRET_ACCESS_KEY": values["AWS_SECRET_ACCESS_KEY"]}
    copy = {**offsite, "RESTIC_FROM_REPOSITORY": str(LOCAL_REPOSITORY),
            "RESTIC_FROM_PASSWORD_FILE": str(PASSWORD)}
    return {"local": local, "offsite": offsite, "copy": copy}


def restic(env, *args):
    # Output can contain private paths. Keep it off the journal and bound memory use.
    output = STATE / "output.json"
    budget = SAFETY.Budget(STATE, 16 * 1024**2, POLICY["min_free_bytes"])
    with output.open("wb") as target:
        SAFETY.stream_process([RESTIC, "--no-cache", *args], target, budget, env, timeout=7200)
    return output.read_text()


def snapshot_id(output):
    rows = [json.loads(line) for line in output.splitlines() if line.strip()]
    require(rows and not any(row.get("message_type") == "error" for row in rows))
    require(not any(row.get("error_count", 0) for row in rows))
    summaries = [row for row in rows if row.get("message_type") == "summary"]
    require(len(summaries) == 1)
    identity = summaries[0].get("snapshot_id", "")
    require(re.fullmatch(r"[0-9a-f]{64}", identity))
    return identity


def verify_snapshot(output, identity, run_tag, bundle):
    rows = json.loads(output)
    require(len(rows) == 1)
    row = rows[0]
    require(row["id"] == identity and row["hostname"] == HOST
            and {TAG, run_tag}.issubset(row.get("tags", []))
            and row["paths"] == [str(bundle)])


def backup(envs, checkpoint=False):
    work = STATE / "work"
    # Only this fixed private staging directory; lock held by caller.
    require(not work.exists() and not work.is_symlink())
    budget = SAFETY.Budget(STATE, POLICY["max_staging_bytes"] // 2, POLICY["min_free_bytes"])
    work.mkdir(mode=0o700)
    try:
        bundle = work / "bundle.tar"
        SAFETY.stage("collection")
        print('{"event":"started","stage":"collection"}', flush=True)
        with bundle.open("xb") as output:
            collector = ["/usr/bin/sudo", "-n", "--", COLLECTOR]
            if checkpoint:
                collector.append("--checkpoint")
            SAFETY.stream_process(collector, output, budget,
                                  {"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"},
                                  timeout=7200, collector=True)
        require(bundle.stat().st_size > 0)
        run_tag = "run-" + datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ-") + uuid.uuid4().hex
        SAFETY.stage("upload")
        env = envs["local"]
        result = restic(env, "backup", "--json", "--host", HOST, "--tag", TAG, "--tag", "candidate",
                        "--tag", run_tag, *(["--tag", "migration-checkpoint"] if checkpoint else []),
                        "--group-by", "host,paths", str(bundle))
        identity = snapshot_id(result)
        SAFETY.stage("snapshot_verification")
        verify_snapshot(restic(env, "snapshots", "--json", identity), identity, run_tag, bundle)
        # A partial Restic backup may have a snapshot despite a nonzero exit. Only
        # confirmed complete snapshots may participate in normal retention buckets.
        verified_tag = "checkpoint-verified" if checkpoint else "verified"
        restic(env, "tag", "--add", verified_tag, "--remove", "candidate", identity)
        promoted = restic(env, "snapshots", "--json", "--host", HOST, "--tag", f"{TAG},{run_tag},{verified_tag}")
        rows = json.loads(promoted)
        require(len(rows) == 1 and re.fullmatch(r"[0-9a-f]{64}", rows[0].get("id", ""))
                and "candidate" not in rows[0].get("tags", []) and verified_tag in rows[0].get("tags", []))
        identity = rows[0]["id"]  # Tagging changes Restic's snapshot ID.
        verify_snapshot(promoted, identity, run_tag, bundle)
        print(json.dumps({"event": "snapshot_uploaded", "snapshot_id": identity,
                          "job_complete": False}), flush=True)
        # Off-host copy of exactly this verified snapshot. Copy keeps host, tags and paths.
        SAFETY.stage("offsite")
        restic(envs["copy"], "copy", identity)
        copied = restic(envs["offsite"], "snapshots", "--json", "--host", HOST,
                        "--tag", f"{TAG},{run_tag},{verified_tag}")
        rows = json.loads(copied)
        require(len(rows) == 1 and re.fullmatch(r"[0-9a-f]{64}", rows[0].get("id", "")))
        offsite_identity = rows[0]["id"]
        verify_snapshot(copied, offsite_identity, run_tag, bundle)
        print(json.dumps({"event": "snapshot_copied", "offsite_snapshot_id": offsite_identity,
                          "job_complete": False}), flush=True)
    finally:
        # Failure cleanup never constitutes backup success; previous success record is unchanged.
        previous_stage = SAFETY.STAGE
        SAFETY.stage("cleanup")
        shutil.rmtree(work)
        (STATE / "output.json").unlink(missing_ok=True)
        (STATE / "last-success.pending").unlink(missing_ok=True)
        SAFETY.stage(previous_stage)
    SAFETY.stage("success_record")
    record = {"snapshot_id": identity, "offsite_snapshot_id": offsite_identity, "run_tag": run_tag,
              "verified_at": datetime.datetime.now(datetime.timezone.utc).isoformat()}
    pending = STATE / "last-success.pending"
    pending.write_text(json.dumps(record) + "\n")
    pending.replace(STATE / ("last-checkpoint.json" if checkpoint else "last-success.json"))
    print(json.dumps({"event": "checkpoint_complete" if checkpoint else "backup_complete",
                      "snapshot_id": identity, "offsite_snapshot_id": offsite_identity}), flush=True)


def retention_approved():
    info = APPROVAL.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022)
    approval = json.loads(APPROVAL.read_text())
    require(approval.get("isolated_restore_verified") is True
            and re.fullmatch(r"[0-9a-f]{64}", approval.get("snapshot_id", ""))
            and approval.get("verified_at"))
    return approval["snapshot_id"]


def retention_args(dry_run):
    # Unique run tags MUST NOT form separate retention groups. Checkpoints are never selected.
    args = ["forget", "--json", "--host", HOST, "--tag", TAG + ",verified", "--group-by", "host,paths", *KEEP]
    return args + (["--dry-run"] if dry_run else ["--prune"])


def removed_count(output):
    """Count removals. After deleting, forget --prune appends its prune report to the JSON groups."""
    groups, _ = json.JSONDecoder().raw_decode(output.lstrip())
    require(isinstance(groups, list))
    return sum(len(group.get("remove") or []) for group in groups)


def apply_retention(envs):
    """Delete old daily snapshots only after a recorded restore drill and a fresh success."""
    SAFETY.stage("retention")
    retention_approved()
    latest = json.loads((STATE / "last-success.json").read_text())
    verified = datetime.datetime.fromisoformat(latest["verified_at"])
    age = datetime.datetime.now(datetime.timezone.utc) - verified
    require(datetime.timedelta(0) <= age <= datetime.timedelta(days=2))
    removed = 0
    for name, key in (("local", "snapshot_id"), ("offsite", "offsite_snapshot_id")):
        identity = latest[key]
        require(re.fullmatch(r"[0-9a-f]{64}", identity))
        verify_snapshot(restic(envs[name], "snapshots", "--json", identity), identity,
                        latest["run_tag"], STATE / "work/bundle.tar")
        removed += removed_count(restic(envs[name], *retention_args(dry_run=False)))
    return removed


def ping(suffix=""):
    """Best-effort dead-man's-switch signal. Never log the URL; never fail the job on it."""
    if not PING_URL:
        return
    try:
        request = urllib.request.Request(PING_URL + suffix, data=b"", method="POST")
        with urllib.request.urlopen(request, timeout=10):
            pass
    except Exception:
        print('{"event":"ping_failed"}', flush=True)


def main():
    global SAFETY, POLICY
    require(len(sys.argv) == 2 and sys.argv[1] in
            ("backup", "checkpoint", "checkpoint-ready", "retention-preview", "retention-apply", "check", "check-full"))
    os.umask(0o077)
    SAFETY = load_safety()
    POLICY = SAFETY.load_policy()
    envs = environment()
    info = STATE.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.geteuid() and stat.S_IMODE(info.st_mode) == 0o700)
    with (STATE / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        completed_backup = False
        try:
            SAFETY.stage("repository")
            for name, key in (("local", "local_repository_id"), ("offsite", "offsite_repository_id")):
                config = json.loads(restic(envs[name], "cat", "config"))
                require(config.get("id") == POLICY[key])
            action = sys.argv[1]
            if action == "checkpoint-ready":
                subprocess.run(["/usr/bin/sudo", "-n", "-l", "--", COLLECTOR, "--checkpoint"], check=True,
                               stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                require(not (STATE / "work").exists())
                SAFETY.Budget(STATE, POLICY["max_staging_bytes"] // 2, POLICY["min_free_bytes"])
                print("Checkpoint collector ready")
            elif action in ("backup", "checkpoint"):
                backup(envs, checkpoint=action == "checkpoint")
                completed_backup = True
                # The daily job prunes automatically once a restore drill has been recorded.
                if action == "backup" and APPROVAL.exists():
                    removed = apply_retention(envs)
                    print(json.dumps({"event": "retention_complete", "removed": removed}), flush=True)
            elif action == "retention-preview":
                SAFETY.stage("retention")
                removed = 0
                for name in ("local", "offsite"):
                    removed += removed_count(restic(envs[name], *retention_args(dry_run=True)))
                print(f"Mortis {action} completed; removal candidates: {removed}.")
            elif action == "retention-apply":
                removed = apply_retention(envs)
                print(f"Mortis {action} completed; removed: {removed}.")
            else:
                SAFETY.stage("integrity")
                args = ["check"] + (["--read-data"] if action == "check-full" else [])
                for name in ("local", "offsite"):
                    restic(envs[name], *args)
                print(f"Mortis {action} completed.")
        finally:
            # backup() already cleaned required staging before its success marker.
            if not completed_backup:
                previous_stage = SAFETY.STAGE
                SAFETY.stage("cleanup")
                (STATE / "output.json").unlink(missing_ok=True)
                (STATE / "last-success.pending").unlink(missing_ok=True)
                SAFETY.stage(previous_stage)


def interrupted(*_):
    if SAFETY:
        raise SAFETY.Failure("interrupted")
    raise RuntimeError("Interrupted")


def entrypoint():
    daily = sys.argv[1:] == ["backup"]
    try:
        main()
    except Exception as error:
        print(SAFETY.diagnostic(error, "backup") if SAFETY else
              '{"event":"failed","program":"backup","stage":"preflight","code":"validation_failed"}', file=sys.stderr)
        if daily:
            ping("/fail")
        sys.exit(1)
    if daily:
        ping()


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGINT, interrupted)
    entrypoint()
