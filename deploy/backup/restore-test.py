#!/usr/bin/python3 -I
"""Explicit isolated restore drill; refuses a Docker daemon with any containers/volumes."""

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import signal
import socket
import subprocess
import sys
import tarfile
import time
import uuid

DOCKER = ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock"]


def require(condition):
    if not condition:
        raise RuntimeError("Restore safety check failed")


def docker(*args, **kwargs):
    return subprocess.run(DOCKER + list(args), check=True, stderr=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, timeout=1800, **kwargs).stdout


def extract(bundle, output):
    """No tar extraction API: write only allowlisted regular files into a new directory."""
    output.mkdir(mode=0o700, parents=False, exist_ok=False)
    seen = set()
    with tarfile.open(bundle, "r:") as archive:
        for member in archive:
            relative = PurePosixPath(member.name)
            require(not relative.is_absolute() and ".." not in relative.parts
                    and relative.parts and str(relative) == member.name.rstrip("/")
                    and str(relative) not in seen)
            seen.add(str(relative))
            require(relative.parts[0] in ("database.dump", "metadata.json", "checksums.json", "portraits", "deployment"))
            if relative.parts[0] == "deployment" and len(relative.parts) > 1:
                require(len(relative.parts) == 2 and relative.parts[1] in ("compose.yaml", "Caddyfile", ".env"))
            if relative.parts[0] not in ("portraits", "deployment"):
                require(len(relative.parts) == 1 and member.isfile())
            path = output.joinpath(*relative.parts)
            require(member.isdir() or member.isfile())  # Reject links, devices and FIFOs.
            if member.isdir():
                path.mkdir(mode=0o700)
            else:
                with archive.extractfile(member) as source, path.open("xb") as target:
                    shutil.copyfileobj(source, target, length=1024 * 1024)
                path.chmod(0o600)
    checksums = json.loads((output / "checksums.json").read_text())
    actual = {str(path.relative_to(output)) for path in output.rglob("*") if path.is_file()}
    require(set(checksums) == actual - {"checksums.json"})
    require({"database.dump", "metadata.json", "deployment/.env", "deployment/compose.yaml", "deployment/Caddyfile"}.issubset(actual))
    for relative, expected in checksums.items():
        require(re.fullmatch(r"[0-9a-f]{64}", expected))
        with (output / relative).open("rb") as source:
            digest = hashlib.sha256()
            for chunk in iter(lambda: source.read(1024 * 1024), b""):
                digest.update(chunk)
            require(digest.hexdigest() == expected)
    metadata = json.loads((output / "metadata.json").read_text())
    require(metadata["format"] == 1 and metadata["project"] == "mortis-ai-production")
    require((output / "portraits").is_dir())
    return metadata


def assert_isolated():
    # Stronger than checking names: a dedicated empty daemon is required.
    require(not docker("ps", "--all", "--quiet").strip())
    require(not docker("volume", "ls", "--quiet").strip())


def inspect_owned(identity, run):
    item = json.loads(docker("inspect", identity))[0]
    require(item["Id"] == identity and item["Config"]["Labels"].get("mortis.restore-run") == run)
    require(item["HostConfig"]["NetworkMode"] == "none" and not item["HostConfig"].get("PortBindings"))
    require(all(m["Type"] == "tmpfs" for m in item["Mounts"]))


def query(identity, sql):
    return docker("exec", "-i", identity, "psql", "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1",
                  "-U", "restore_operator", "-d", "mortis_restore",
                  input=("BEGIN READ ONLY;\n" + sql + "\nROLLBACK;\n").encode()).decode().splitlines()[1:-1]


def drill(bundle, output, image, confirmed_host):
    require(confirmed_host == socket.gethostname())
    require(re.fullmatch(r"[^\s]+@sha256:[0-9a-f]{64}", image))
    resolved = output.resolve()
    require(not any(resolved.is_relative_to(path) for path in
                    ("/opt/mortis-ai", "/var/lib/docker", "/var/lib/mortis-backup")))
    assert_isolated()
    metadata = extract(bundle, output)
    require(image in metadata["services"]["postgres"]["repository_digests"])
    run = uuid.uuid4().hex
    identity = None
    try:
        identity = docker("create", "--pull=never", "--name", "mortis-restore-" + run,
                          "--label", "mortis.restore-run=" + run, "--network", "none",
                          "--log-driver", "none",
                          "--tmpfs", "/var/lib/postgresql/data:rw,nosuid,size=4g",
                          "--memory", "5g", "--security-opt", "no-new-privileges:true",
                          "--env", "POSTGRES_USER=restore_operator", "--env", "POSTGRES_DB=mortis_restore",
                          "--env", "POSTGRES_HOST_AUTH_METHOD=trust", image).decode().strip()
        require(re.fullmatch(r"[0-9a-f]{64}", identity))
        inspect_owned(identity, run)
        docker("start", identity)
        deadline = time.monotonic() + 90
        while True:
            try:
                docker("exec", identity, "pg_isready", "-U", "restore_operator", "-d", "mortis_restore")
                break
            except subprocess.CalledProcessError:
                require(time.monotonic() < deadline)
                time.sleep(1)
        with (output / "database.dump").open("rb") as source:
            docker("exec", "-i", identity, "pg_restore", "--no-owner", "--no-privileges",
                   "--exit-on-error", "--single-transaction", "-U", "restore_operator", "-d", "mortis_restore", stdin=source)
        require(query(identity, "SELECT string_agg(version, ',' ORDER BY installed_rank) FROM flyway_schema_history WHERE success;") ==
                [",".join(str(i) for i in range(1, 16))])
        require(query(identity, "SELECT count(*) FROM flyway_schema_history WHERE NOT success;") == ["0"])
        require(query(identity, "SELECT state FROM installation_state WHERE singleton;") == ["COMPLETE"])
        require(query(identity, "SELECT count(*) FROM app_users WHERE role='ADMIN' AND status='ACTIVE';")[0] != "0")
        query(identity, "SELECT validate_workspace_ownership();")
        require(query(identity, "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='characters' AND column_name='example_dialogues';") == ["1"])
        missing = 0
        for row in query(identity, "SELECT storage_key || '|' || file_size FROM character_portraits;"):
            key, size = row.split("|")
            require(re.fullmatch(r"[0-9a-f-]{36}", key))
            portrait = output / "portraits" / (key + ".png")
            if not portrait.is_file() or portrait.stat().st_size != int(size):
                missing += 1
        counts = query(identity, "SELECT (SELECT count(*) FROM app_users), (SELECT count(*) FROM characters), (SELECT count(*) FROM conversations), (SELECT count(*) FROM messages);")
        report = {"database_restore": "passed", "flyway": "V1-V15", "ownership": "passed",
                  "counts_accounts_characters_conversations_messages": counts,
                  "missing_or_wrong_size_portraits": missing, "source_started_at": metadata["started_at"]}
        (output / "restore-report.json").write_text(json.dumps(report, indent=2) + "\n")
        require(missing == 0)
        print("Isolated restore passed: V15, ownership and all referenced portrait sizes verified.")
    finally:
        if identity:
            inspect_owned(identity, run)
            docker("rm", "--force", "--volumes", identity)
            print("Owned isolated restore container removed.")


def interrupted(*_):
    raise RuntimeError("Interrupted")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--postgres-image", required=True)
    parser.add_argument("--confirm-isolated-host", required=True)
    args = parser.parse_args()
    os.umask(0o077)
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGINT, interrupted)
    try:
        drill(args.bundle, args.output, args.postgres_image, args.confirm_isolated_host)
    except Exception:
        print("Isolated restore FAILED; inspect the private staging directory/report. No recovery success is implied.", file=sys.stderr)
        sys.exit(1)
