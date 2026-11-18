#!/usr/bin/python3 -I
"""Deploy-user Restic orchestration. No shell sourcing, credentials or raw logs."""

import datetime
import fcntl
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
REPO_ID_PREFIX = "99aee5b309"
HOST = "mortis-ai-production"
TAG = "mortis-ai-production"
COLLECTOR = "/usr/local/sbin/mortis-backup-collect"
RESTIC = "/usr/bin/restic"
SSH_COMMAND = ("ssh -oBatchMode=yes -oStrictHostKeyChecking=yes -oIdentitiesOnly=yes "
               "-p 23 -i /home/deploy/.ssh/mortis_storagebox_ed25519 mortis-storagebox -s sftp")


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
    with output.open("wb") as target:
        subprocess.run([RESTIC, "-o", "sftp.command=" + SSH_COMMAND, *args], env=env,
                       stdout=target, stderr=subprocess.DEVNULL, check=True, timeout=7200)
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


def backup(env):
    work = STATE / "work"
    # Only this fixed private staging directory; lock held by caller.
    require(not work.exists() and not work.is_symlink())
    work.mkdir(mode=0o700)
    try:
        bundle = work / "bundle.tar"
        print("Mortis backup: collecting online database, portraits and configuration.", flush=True)
        with bundle.open("xb") as output:
            subprocess.run(["/usr/bin/sudo", "-n", "--", COLLECTOR], stdout=output,
                           stderr=subprocess.DEVNULL, check=True, timeout=7200,
                           env={"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"})
        require(bundle.stat().st_size > 0)
        run_tag = "run-" + datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ-") + uuid.uuid4().hex
        result = restic(env, "backup", "--json", "--host", HOST, "--tag", TAG, "--tag", "candidate",
                        "--tag", run_tag, "--group-by", "host,paths", str(bundle))
        identity = snapshot_id(result)
        verify_snapshot(restic(env, "snapshots", "--json", identity), identity, run_tag, bundle)
        # A partial Restic backup may have a snapshot despite a nonzero exit. Only
        # confirmed complete snapshots may participate in normal retention buckets.
        restic(env, "tag", "--add", "verified", "--remove", "candidate", identity)
        promoted = restic(env, "snapshots", "--json", "--host", HOST, "--tag", f"{TAG},{run_tag},verified")
        rows = json.loads(promoted)
        require(len(rows) == 1 and re.fullmatch(r"[0-9a-f]{64}", rows[0].get("id", ""))
                and "candidate" not in rows[0].get("tags", []))
        identity = rows[0]["id"]  # Tagging changes Restic's snapshot ID.
        verify_snapshot(promoted, identity, run_tag, bundle)
        record = {"snapshot_id": identity, "run_tag": run_tag,
                  "verified_at": datetime.datetime.now(datetime.timezone.utc).isoformat()}
        pending = STATE / "last-success.pending"
        pending.write_text(json.dumps(record) + "\n")
        pending.replace(STATE / "last-success.json")
        print(f"Mortis backup verified: {identity}", flush=True)
    finally:
        # Failure cleanup never constitutes backup success; previous success record is unchanged.
        shutil.rmtree(work)


def retention_approved():
    info = APPROVAL.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022)
    approval = json.loads(APPROVAL.read_text())
    require(approval.get("isolated_restore_verified") is True
            and re.fullmatch(r"[0-9a-f]{64}", approval.get("snapshot_id", ""))
            and approval.get("verified_at"))
    return approval["snapshot_id"]


def main():
    require(len(sys.argv) == 2 and sys.argv[1] in
            ("backup", "retention-preview", "retention-apply", "check", "check-full"))
    os.umask(0o077)
    env = environment()
    info = STATE.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.geteuid() and stat.S_IMODE(info.st_mode) == 0o700)
    with (STATE / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            config = json.loads(restic(env, "cat", "config"))
            require(re.fullmatch(r"[0-9a-f]{64}", config.get("id", ""))
                    and config["id"].startswith(REPO_ID_PREFIX))
            action = sys.argv[1]
            if action == "backup":
                backup(env)
            elif action.startswith("retention-"):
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
                args = ["check"] + (["--read-data"] if action == "check-full" else [])
                restic(env, *args)
                print(f"Mortis {action} completed.")
        finally:
            (STATE / "output.json").unlink(missing_ok=True)
            (STATE / "last-success.pending").unlink(missing_ok=True)


def interrupted(*_):
    raise RuntimeError("Interrupted")


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGINT, interrupted)
    try:
        main()
    except Exception:
        print("Mortis backup operation FAILED. No success is implied; check configuration, access and service status.", file=sys.stderr)
        sys.exit(1)
