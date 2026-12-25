#!/usr/bin/python3 -I
"""Forced SSH command on the dedicated recovery VM. Receives one JSON request on stdin."""
import importlib.util
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tarfile
import tempfile

DRILLS = Path("/usr/local/lib/mortis-recovery")
REPOSITORY_ID = Path("/etc/mortis-recovery/repository-id")


def require(condition):
    if not condition:
        raise ValueError("invalid checkpoint or recovery environment")


def main():
    os.umask(0o077)
    raw = sys.stdin.buffer.read(1025)
    require(len(raw) <= 1024)
    request = json.loads(raw)
    version = request["schema"]
    require(type(version) is int and version > 0 and os.geteuid() != 0)
    drill = DRILLS / f"V{version}" / "restore-test.py"
    require(drill.is_file())
    # Use the reviewed drill for the source schema, including its empty-daemon checks.
    spec = importlib.util.spec_from_file_location("restore", drill)
    restore = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(restore)
    require(restore.SCHEMA_VERSION == version)
    restore.assert_isolated()
    env = {"HOME": str(Path.home()), "PATH": "/usr/bin:/bin", "LANG": "C",
           "RESTIC_REPOSITORY": "sftp:mortis-storagebox:/home/mortis-ai-production",
           "RESTIC_PASSWORD_FILE": "/secure/recovery/restic-password"}
    restic = ["/usr/bin/restic", "--no-cache"]
    expected = REPOSITORY_ID.read_text().strip()
    require(re.fullmatch("[0-9a-f]{64}", expected) and
            json.loads(subprocess.check_output([*restic, "cat", "config"], env=env))["id"] == expected)
    if set(request) == {"schema"}:
        print("Recovery ready")
        return
    snapshot = request["snapshot"]
    require(set(request) == {"schema", "snapshot"} and re.fullmatch("[a-f0-9]{64}", snapshot))
    row, = json.loads(subprocess.check_output([*restic, "snapshots", "--json", snapshot], env=env))
    archive_path = "/var/lib/mortis-backup/work/bundle.tar"
    require(row["id"] == snapshot and row["hostname"] == "mortis-ai-production" and
            {"checkpoint-verified", "migration-checkpoint", "mortis-ai-production"}.issubset(row["tags"]) and
            row["paths"] == [archive_path])
    with tempfile.TemporaryDirectory(prefix="mortis-checkpoint-", dir=Path.home()) as tmp:
        bundle = Path(tmp) / "bundle.tar"
        with bundle.open("xb") as stream:
            subprocess.run([*restic, "dump", snapshot, archive_path], env=env, stdout=stream, check=True)
        with tarfile.open(bundle, "r:") as archive:
            member = archive.getmember("metadata.json")
            require(member.isfile() and member.size <= 1024**2)
            meta = json.load(archive.extractfile(member))
        require(meta["consistency"] == "stopped-writer checkpoint")
        image = meta["services"]["postgres"]["repository_digests"][0]
        require(re.fullmatch(r"[^\s@]+@sha256:[0-9a-f]{64}", image))
        restore.docker("pull", image)
        output = Path(tmp) / "restored"
        restore.drill(bundle, output, image, socket.gethostname())
        report = json.loads((output / "restore-report.json").read_text())
        require(report["flyway"] == f"V1-V{version}" and report["missing_or_wrong_size_portraits"] == 0)
        if version >= 24:
            require(report["missing_or_wrong_size_chat_image_files"] == 0)
        if version >= 27:
            require(report["missing_or_wrong_size_gallery_files"] == 0)
    print("Verified checkpoint " + snapshot)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Recovery check failed. Inspect the dedicated recovery VM.")
