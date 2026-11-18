#!/usr/bin/python3 -I
"""Root-only, argument-free production collector. Never executes Compose or .env."""

import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import stat
import subprocess
import sys
import tarfile
import tempfile

PROJECT = "mortis-ai-production"
DEPLOY = Path("/opt/mortis-ai/deploy")
STATE = Path("/var/lib/mortis-backup-root")
PORTRAITS = Path("/var/lib/docker/volumes/mortis-ai-production_portraits/_data")
SERVICES = ("postgres", "backend", "frontend", "caddy")
ENV = {"PATH": "/usr/bin:/bin", "HOME": "/root", "LANG": "C.UTF-8"}
DOCKER = ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock",
          "--config", "/etc/mortis-backup/docker"]


def require(condition):
    if not condition:
        raise RuntimeError("Collection safety check failed")


def command(args, **kwargs):
    return subprocess.run(DOCKER + args, env=ENV, stderr=subprocess.DEVNULL,
                          check=True, timeout=3600, **kwargs)


def docker_json(args):
    return json.loads(command(args, stdout=subprocess.PIPE).stdout)


def private_root_directory(path):
    info = path.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0
            and stat.S_IMODE(info.st_mode) == 0o700)


def inventory():
    result = {}
    database_user = None
    for service in SERVICES:
        ids = command(["ps", "--all", "--quiet", "--no-trunc",
                       "--filter", f"label=com.docker.compose.project={PROJECT}",
                       "--filter", f"label=com.docker.compose.service={service}",
                       "--filter", "label=com.docker.compose.oneoff=False"],
                      stdout=subprocess.PIPE).stdout.decode().split()
        require(len(ids) == 1 and re.fullmatch(r"[0-9a-f]{64}", ids[0]))
        item = docker_json(["inspect", ids[0]])[0]
        require(item["State"]["Running"])
        require(item["Config"]["Labels"]["com.docker.compose.project"] == PROJECT)
        require(item["Config"]["Labels"]["com.docker.compose.service"] == service)
        require(not item.get("HostConfig", {}).get("Privileged"))
        image = docker_json(["image", "inspect", item["Image"]])[0]
        digests = image.get("RepoDigests") or []
        require(digests and all(re.fullmatch(r"[^\s]+@sha256:[0-9a-f]{64}", d) for d in digests))
        # Deliberately exclude environment, labels, logs and full Docker inspect output.
        result[service] = {"container_id": ids[0], "image_id": item["Image"],
                           "configured_image": item["Config"]["Image"],
                           "repository_digests": sorted(digests)}
        if service in ("postgres", "backend"):
            name = PROJECT + ("_postgres_data" if service == "postgres" else "_portraits")
            target = "/var/lib/postgresql/data" if service == "postgres" else "/var/lib/mortis/portraits"
            mounts = [m for m in item["Mounts"] if m["Destination"] == target]
            require(len(mounts) == 1 and mounts[0]["Type"] == "volume" and mounts[0]["Name"] == name)
            volume = docker_json(["volume", "inspect", name])[0]
            require(volume["Driver"] == "local" and not volume.get("Options"))
            require(volume["Labels"]["com.docker.compose.project"] == PROJECT)
            expected = f"/var/lib/docker/volumes/{name}/_data"
            require(volume["Mountpoint"] == expected and mounts[0]["Source"] == expected)
        if service == "postgres":
            require(item["State"].get("Health", {}).get("Status") == "healthy")
            require(not item["HostConfig"].get("PortBindings"))
            variables = dict(v.split("=", 1) for v in item["Config"]["Env"] if "=" in v)
            for key in ("POSTGRES_DB", "POSTGRES_USER"):
                require(re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,62}", variables.get(key, "")))
            result[service]["database"] = variables["POSTGRES_DB"]
            database_user = variables["POSTGRES_USER"]
        if service == "backend":
            variables = dict(v.split("=", 1) for v in item["Config"]["Env"] if "=" in v)
            require(variables.get("DB_HOST") == "postgres" and variables.get("DB_PORT") == "5432"
                    and variables.get("DB_NAME") == result["postgres"]["database"]
                    and variables.get("DB_USER") == database_user)
            require(not any(key.startswith("SPRING_DATASOURCE_") and not key.startswith("SPRING_DATASOURCE_HIKARI_")
                            for key in variables))
    return result


def copy_regular(source_fd, name, destination):
    """Never follow a file symlink, even if it is swapped after directory listing."""
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=source_fd)
    with os.fdopen(fd, "rb") as source:
        before = os.fstat(source.fileno())
        require(stat.S_ISREG(before.st_mode))
        with destination.open("xb") as target:
            shutil.copyfileobj(source, target, length=1024 * 1024)
        after = os.fstat(source.fileno())
        require((before.st_size, before.st_mtime_ns, before.st_ctime_ns) ==
                (after.st_size, after.st_mtime_ns, after.st_ctime_ns))
    destination.chmod(0o600)


def copy_tree(source_fd, destination):
    destination.mkdir(mode=0o700)
    for name in sorted(os.listdir(source_fd)):
        info = os.stat(name, dir_fd=source_fd, follow_symlinks=False)
        if stat.S_ISDIR(info.st_mode):
            child = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=source_fd)
            try:
                copy_tree(child, destination / name)
            finally:
                os.close(child)
        else:
            copy_regular(source_fd, name, destination / name)


def capture(directory):
    before = inventory()
    started = datetime.datetime.now(datetime.timezone.utc).isoformat()
    postgres = before["postgres"]["container_id"]
    version = command(["exec", postgres, "pg_dump", "--version"], stdout=subprocess.PIPE).stdout
    require(re.search(rb"\(PostgreSQL\) 17\.", version))
    dump = directory / "database.dump"
    with dump.open("xb") as output:
        command(["exec", postgres, "sh", "-c",
                 'exec env -i PATH=/usr/local/bin:/usr/bin:/bin pg_dump '
                 '--host=/var/run/postgresql --username="$POSTGRES_USER" '
                 '--dbname="$POSTGRES_DB" --no-password --format=custom --lock-wait-timeout=30s'],
                stdout=output)
    require(dump.stat().st_size > 5)
    with dump.open("rb") as source:
        require(source.read(5) == b"PGDMP")
        source.seek(0)
        command(["exec", "-i", postgres, "pg_restore", "--list"], stdin=source, stdout=subprocess.DEVNULL)

    fd = os.open(PORTRAITS, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        copy_tree(fd, directory / "portraits")
    finally:
        os.close(fd)
    config = directory / "deployment"
    config.mkdir(mode=0o700)
    fd = os.open(DEPLOY, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        info = os.stat(".env", dir_fd=fd, follow_symlinks=False)
        require(stat.S_ISREG(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o600)
        for name in ("compose.yaml", "Caddyfile", ".env"):
            copy_regular(fd, name, config / name)
    finally:
        os.close(fd)
    require(inventory() == before)  # Reject concurrent container/image changes.
    metadata = {"format": 1, "project": PROJECT, "started_at": started,
                "completed_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                "services": before, "consistency": "online SQL snapshot; portraits copied later, not atomic",
                "portrait_restore_uid": 10001, "portrait_restore_gid": 10001,
                "excluded": ["live PostgreSQL files", "Caddy certificate volumes", "SSH keys", "Restic password"]}
    (directory / "metadata.json").write_text(json.dumps(metadata, indent=2) + "\n")
    checksums = {}
    for path in sorted(directory.rglob("*")):
        if path.is_file():
            with path.open("rb") as source:
                digest = hashlib.sha256()
                for chunk in iter(lambda: source.read(1024 * 1024), b""):
                    digest.update(chunk)
                checksums[str(path.relative_to(directory))] = digest.hexdigest()
    (directory / "checksums.json").write_text(json.dumps(checksums, indent=2) + "\n")


def main():
    require(os.geteuid() == 0 and len(sys.argv) == 1)
    os.umask(0o077)
    private_root_directory(STATE)
    with (STATE / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with tempfile.TemporaryDirectory(prefix="capture-", dir=STATE) as temporary:
            directory = Path(temporary)
            capture(directory)
            with tarfile.open(fileobj=sys.stdout.buffer, mode="w|") as archive:
                for path in sorted(directory.iterdir()):
                    archive.add(path, arcname=path.name, recursive=True)


def interrupted(*_):
    raise RuntimeError("Interrupted")


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGINT, interrupted)
    try:
        main()
    except Exception:
        print("Mortis backup collection failed; no complete backup is implied.", file=sys.stderr)
        sys.exit(1)
