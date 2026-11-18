#!/usr/bin/python3 -I
"""Real Restic-only local fixture; requires explicit opt-in inside a disposable container."""

import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import resource
import subprocess
import tempfile
import uuid


def require(value):
    if not value:
        raise RuntimeError("Fixture safety check failed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--confirm-local-fixture", action="store_true", required=True)
    parser.parse_args()
    require(os.geteuid() != 0 and Path("/.dockerenv").is_file() and not Path("/var/run/docker.sock").exists())
    os.umask(0o077)
    spec = importlib.util.spec_from_file_location("backup", Path(__file__).resolve().parents[1] / "backup/backup.py")
    backup = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(backup)
    with tempfile.TemporaryDirectory(prefix="mortis-restic-fixture-") as temporary:
        base = Path(temporary)
        password = base / "password"
        password.write_text(uuid.uuid4().hex)
        env = {"PATH": "/usr/bin:/bin", "HOME": str(base), "LANG": "C.UTF-8"}
        def restic(*args):
            return subprocess.run(["/usr/bin/restic", "--no-cache", "--repo", str(base / "repository"),
                                   "--password-file", str(password), *args], env=env, check=True,
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=180).stdout.decode()
        require(restic("version").startswith("restic 0.16.4 "))
        initialized = [json.loads(line) for line in restic("init", "--json").splitlines()]
        expected = next(row["id"] for row in initialized if row.get("message_type") == "initialized")
        require(json.loads(restic("cat", "config"))["id"] == expected)
        payload = base / "bundle.tar"
        with payload.open("wb") as output:
            for _ in range(16):
                output.write(os.urandom(1024**2))
        run_tag = "run-fixture-" + uuid.uuid4().hex
        result = restic("backup", "--json", "--host", backup.HOST, "--tag", backup.TAG,
                        "--tag", "candidate", "--tag", run_tag, "--group-by", "host,paths", str(payload))
        identity = backup.snapshot_id(result)
        backup.verify_snapshot(restic("snapshots", "--json", identity), identity, run_tag, payload)
        restic("tag", "--add", "verified", "--remove", "candidate", identity)
        promoted = restic("snapshots", "--json", "--host", backup.HOST, "--tag", f"{backup.TAG},{run_tag},verified")
        final = json.loads(promoted)[0]["id"]
        require(final != identity)
        backup.verify_snapshot(promoted, final, run_tag, payload)
        restored = base / "restored"
        restic("restore", final, "--target", str(restored))
        restored_file = restored / str(payload).lstrip("/")
        require(hashlib.sha256(restored_file.read_bytes()).digest() == hashlib.sha256(payload.read_bytes()).digest())
        preview = json.loads(restic("forget", "--json", "--dry-run", "--host", backup.HOST,
            "--tag", backup.TAG + ",verified", "--group-by", "host,paths",
            "--keep-daily", "7", "--keep-weekly", "4", "--keep-monthly", "3"))
        require(not any(group.get("remove") for group in preview))
        restic("check", "--read-data")
        print(json.dumps({"restic_fixture": "passed", "payload_bytes": payload.stat().st_size,
                          "peak_child_rss_bytes": resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss * 1024,
                          "sftp_tested": False, "production_access": False}))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print('{"event":"restic_fixture_failed"}')
        raise SystemExit(1)
