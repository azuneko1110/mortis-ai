#!/usr/bin/python3 -I
"""Deploy-user Restic orchestration. No shell sourcing, credentials or raw logs."""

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
import uuid

STATE = Path("/var/lib/mortis-backup")
ENV_FILE = Path("/home/deploy/.config/restic/mortis.env")
PASSWORD = Path("/etc/mortis-backup/restic-password")
APPROVAL = Path("/etc/mortis-backup/retention-approved.json")
REPOSITORY = "sftp:mortis-storagebox:/home/mortis-ai-production"
HOST = "mortis-ai-production"
TAG = "mortis-ai-production"
COLLECTOR = "/usr/local/sbin/mortis-backup-collect"
RESTIC = "/usr/bin/restic"
SSH_COMMAND = ("ssh -oBatchMode=yes -oStrictHostKeyChecking=yes -oIdentitiesOnly=yes "
               "-p 23 -i /home/deploy/.ssh/mortis_storagebox_ed25519 mortis-storagebox -s sftp")
SAFETY = None
POLICY = None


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


def environment():
    account = pwd.getpwnam("deploy")
    require(os.geteuid() == account.pw_uid and os.geteuid() != 0)
    private_file(ENV_FILE, account.pw_uid)
    private_file(PASSWORD, account.pw_uid)
    values = {}
    # Accept ordinary KEY=value / export KEY=value, never execute shell expressions.
    for line in ENV_FILE.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:]
        key, separator, value = line.partition("=")
        require(separator and key in ("RESTIC_REPOSITORY", "RESTIC_PASSWORD_FILE") and key not in values)
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        values[key] = value
    require(values == {"RESTIC_REPOSITORY": REPOSITORY, "RESTIC_PASSWORD_FILE": str(PASSWORD)})
    return {**values, "HOME": "/home/deploy", "USER": "deploy", "LOGNAME": "deploy",
            "PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", "RESTIC_CACHE_DIR": str(STATE / "cache")}


def restic(env, *args):
    # Output can contain private paths. Keep it off the journal and bound memory use.
    output = STATE / "output.json"
    budget = SAFETY.Budget(STATE, 16 * 1024**2, POLICY["min_free_bytes"])
    with output.open("wb") as target:
        SAFETY.stream_process([RESTIC, "--no-cache", "-o", "sftp.command=" + SSH_COMMAND, *args],
                              target, budget, env, timeout=7200)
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


def backup(env, checkpoint=False):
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
    finally:
        # Failure cleanup never constitutes backup success; previous success record is unchanged.
        previous_stage = SAFETY.STAGE
        SAFETY.stage("cleanup")
        shutil.rmtree(work)
        (STATE / "output.json").unlink(missing_ok=True)
        (STATE / "last-success.pending").unlink(missing_ok=True)
        SAFETY.stage(previous_stage)
    SAFETY.stage("success_record")
    record = {"snapshot_id": identity, "run_tag": run_tag,
              "verified_at": datetime.datetime.now(datetime.timezone.utc).isoformat()}
    pending = STATE / "last-success.pending"
    pending.write_text(json.dumps(record) + "\n")
    pending.replace(STATE / ("last-checkpoint.json" if checkpoint else "last-success.json"))
    print(json.dumps({"event": "checkpoint_complete" if checkpoint else "backup_complete",
                      "snapshot_id": identity}), flush=True)


def retention_approved():
    info = APPROVAL.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022)
    approval = json.loads(APPROVAL.read_text())
    require(approval.get("isolated_restore_verified") is True
            and re.fullmatch(r"[0-9a-f]{64}", approval.get("snapshot_id", ""))
            and approval.get("verified_at"))
    return approval["snapshot_id"]


def main():
    global SAFETY, POLICY
    require(len(sys.argv) == 2 and sys.argv[1] in
            ("backup", "checkpoint", "checkpoint-ready", "retention-preview", "retention-apply", "check", "check-full"))
    os.umask(0o077)
    SAFETY = load_safety()
    POLICY = SAFETY.load_policy()
    env = environment()
    info = STATE.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.geteuid() and stat.S_IMODE(info.st_mode) == 0o700)
    with (STATE / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        completed_backup = False
        try:
            SAFETY.stage("repository")
            config = json.loads(restic(env, "cat", "config"))
            require(config.get("id") == POLICY["expected_repository_id"])
            action = sys.argv[1]
            if action == "checkpoint-ready":
                subprocess.run(["/usr/bin/sudo", "-n", "-l", "--", COLLECTOR, "--checkpoint"], check=True,
                               stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                require(not (STATE / "work").exists())
                SAFETY.Budget(STATE, POLICY["max_staging_bytes"] // 2, POLICY["min_free_bytes"])
                print("Checkpoint collector ready")
            elif action in ("backup", "checkpoint"):
                backup(env, checkpoint=action == "checkpoint")
                completed_backup = True
            elif action.startswith("retention-"):
                SAFETY.stage("retention")
                # Unique run tags MUST NOT form separate retention groups.
                args = ["forget", "--json", "--host", HOST, "--tag", TAG + ",verified", "--group-by", "host,paths",
                        "--keep-daily", "7", "--keep-weekly", "4", "--keep-monthly", "3"]
                if action == "retention-preview":
                    args.append("--dry-run")
                else:
                    retention_approved()
                    latest = json.loads((STATE / "last-success.json").read_text())
                    identity = latest["snapshot_id"]
                    require(re.fullmatch(r"[0-9a-f]{64}", identity))
                    verified = datetime.datetime.fromisoformat(latest["verified_at"])
                    age = datetime.datetime.now(datetime.timezone.utc) - verified
                    require(datetime.timedelta(0) <= age <= datetime.timedelta(days=2))
                    verify_snapshot(restic(env, "snapshots", "--json", identity), identity,
                                    latest["run_tag"], STATE / "work/bundle.tar")
                groups = json.loads(restic(env, *args))
                removed = sum(len(group.get("remove") or []) for group in groups)
                if action == "retention-apply":
                    restic(env, "prune")
                print(f"Mortis {action} completed; removal candidates: {removed}.")
            else:
                SAFETY.stage("integrity")
                args = ["check"] + (["--read-data"] if action == "check-full" else [])
                restic(env, *args)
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


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGINT, interrupted)
    try:
        main()
    except Exception as error:
        print(SAFETY.diagnostic(error, "backup") if SAFETY else
              '{"event":"failed","program":"backup","stage":"preflight","code":"validation_failed"}', file=sys.stderr)
        sys.exit(1)
