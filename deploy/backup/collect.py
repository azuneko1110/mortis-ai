#!/usr/bin/python3 -I
"""Root-only production collector for online backups and stopped-writer checkpoints."""

import datetime
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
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
SAFETY = None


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


def inventory(checkpoint=False):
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
        if checkpoint and service in ("frontend", "backend"):
            require(item["State"]["Status"] == "exited" and not item["State"]["Running"])
        else:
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
        if checkpoint:
            result[service]["started_at"] = item["State"]["StartedAt"]
            result[service]["finished_at"] = item["State"]["FinishedAt"]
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
            # Backends predating chat images have no configured chat directory.
            if "CHAT_IMAGE_STORAGE_DIR" in variables:
                require(variables["CHAT_IMAGE_STORAGE_DIR"] == "/var/lib/mortis/portraits/chat-images")
                require(not any(m["Destination"].startswith("/var/lib/mortis/portraits/") for m in item["Mounts"]))
            if "GALLERY_STORAGE_DIR" in variables:
                require(variables["GALLERY_STORAGE_DIR"] == "/var/lib/mortis/portraits/gallery")
                require(not any(m["Destination"].startswith("/var/lib/mortis/portraits/") for m in item["Mounts"]))
            require(variables.get("DB_HOST") == "postgres" and variables.get("DB_PORT") == "5432"
                    and variables.get("DB_NAME") == result["postgres"]["database"]
                    and variables.get("DB_USER") == database_user)
            require(not any(key.startswith("SPRING_DATASOURCE_") and not key.startswith("SPRING_DATASOURCE_HIKARI_")
                            for key in variables))
    return result


def copy_regular(source_fd, name, destination, budget):
    """Never follow a file symlink, even if it is swapped after directory listing."""
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=source_fd)
    with os.fdopen(fd, "rb") as source:
        before = os.fstat(source.fileno())
        require(stat.S_ISREG(before.st_mode))
        budget.entry()
        budget.check(before.st_size)
        with destination.open("xb") as target:
            for chunk in iter(lambda: source.read(1024 * 1024), b""):
                budget.write(target, chunk)
        after = os.fstat(source.fileno())
        require((before.st_size, before.st_mtime_ns, before.st_ctime_ns) ==
                (after.st_size, after.st_mtime_ns, after.st_ctime_ns))
    destination.chmod(0o600)


def copy_tree(source_fd, destination, budget):
    budget.entry()
    destination.mkdir(mode=0o700)
    for name in sorted(os.listdir(source_fd)):
        info = os.stat(name, dir_fd=source_fd, follow_symlinks=False)
        if stat.S_ISDIR(info.st_mode):
            child = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=source_fd)
            try:
                copy_tree(child, destination / name, budget)
            finally:
                os.close(child)
        else:
            copy_regular(source_fd, name, destination / name, budget)


def capture(directory, budget, checkpoint=False):
    SAFETY.stage("inventory")
    before = inventory(checkpoint)
    started = datetime.datetime.now(datetime.timezone.utc).isoformat()
    postgres = before["postgres"]["container_id"]
    version = command(["exec", postgres, "pg_dump", "--version"], stdout=subprocess.PIPE).stdout
    require(re.search(rb"\(PostgreSQL\) 17\.", version))
    dump = directory / "database.dump"
    SAFETY.stage("dump")
    with dump.open("xb") as output:
        SAFETY.stream_process(DOCKER + ["exec", postgres, "sh", "-c",
                 'exec env -i PATH=/usr/local/bin:/usr/bin:/bin pg_dump '
                 '--host=/var/run/postgresql --username="$POSTGRES_USER" '
                 '--dbname="$POSTGRES_DB" --no-password --format=custom --lock-wait-timeout=30s'],
                output, budget, ENV)
    SAFETY.stage("dump_validation")
    require(dump.stat().st_size > 5)
    with dump.open("rb") as source:
        require(source.read(5) == b"PGDMP")
    # Reopen: a buffered seek(0) moves only Python's pointer, so the child would read
    # from the OS offset left by read-ahead and see a truncated archive.
    with dump.open("rb") as source:
        command(["exec", "-i", postgres, "pg_restore", "--list"], stdin=source, stdout=subprocess.DEVNULL)

    SAFETY.stage("portraits")
    fd = os.open(PORTRAITS, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        copy_tree(fd, directory / "portraits", budget)
    finally:
        os.close(fd)
    config = directory / "deployment"
    SAFETY.stage("configuration")
    config.mkdir(mode=0o700)
    fd = os.open(DEPLOY, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        info = os.stat(".env", dir_fd=fd, follow_symlinks=False)
        require(stat.S_ISREG(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o600)
        for name in ("compose.yaml", "Caddyfile", ".env"):
            copy_regular(fd, name, config / name, budget)
    finally:
        os.close(fd)
    require(inventory(checkpoint) == before)
    metadata = {"format": 1, "project": PROJECT, "started_at": started,
                "completed_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                "services": before, "consistency": ("stopped-writer checkpoint" if checkpoint else
                                                   "online SQL snapshot; media volume copied later, not atomic"),
                "portrait_restore_uid": 10001, "portrait_restore_gid": 10001,
                "excluded": ["live PostgreSQL files", "Caddy certificate volumes", "SSH keys", "Restic password"]}
    SAFETY.stage("manifest")
    with (directory / "metadata.json").open("xb") as output:
        budget.write(output, (json.dumps(metadata, indent=2) + "\n").encode())
    checksums = {}
    for path in sorted(directory.rglob("*")):
        if path.is_file():
            with path.open("rb") as source:
                digest = hashlib.sha256()
                for chunk in iter(lambda: source.read(1024 * 1024), b""):
                    digest.update(chunk)
                checksums[str(path.relative_to(directory))] = digest.hexdigest()
    with (directory / "checksums.json").open("xb") as output:
        budget.write(output, (json.dumps(checksums, indent=2) + "\n").encode())


def main():
    global SAFETY
    require(os.geteuid() == 0 and sys.argv[1:] in ([], ["--checkpoint"]))
    os.umask(0o077)
    SAFETY = load_safety()
    SAFETY.trusted_path(Path(sys.argv[0]).absolute())
    policy = SAFETY.load_policy()
    private_root_directory(STATE)
    with (STATE / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        require(not list(STATE.glob("capture-*")))
        budget = SAFETY.Budget(STATE, policy["max_staging_bytes"] // 2, policy["min_free_bytes"])
        with tempfile.TemporaryDirectory(prefix="capture-", dir=STATE) as temporary:
            directory = Path(temporary)
            capture(directory, budget, checkpoint=sys.argv[1:] == ["--checkpoint"])
            SAFETY.stage("archive")
            archive_budget = SAFETY.Budget(STATE, policy["max_staging_bytes"] // 2, policy["min_free_bytes"])
            with tarfile.open(fileobj=SAFETY.Writer(sys.stdout.buffer, archive_budget), mode="w|") as archive:
                for path in sorted(directory.iterdir()):
                    archive.add(path, arcname=path.name, recursive=True)
            SAFETY.stage("cleanup")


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
        print(SAFETY.diagnostic(error, "collector") if SAFETY else
              '{"event":"failed","program":"collector","stage":"preflight","code":"validation_failed"}', file=sys.stderr)
        sys.exit(1)
