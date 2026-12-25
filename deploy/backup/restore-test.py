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
import stat
import subprocess
import sys
import tarfile
import time
import uuid

DOCKER = ["/usr/bin/sudo", "-n", "--", "/usr/bin/docker", "--host", "unix:///var/run/docker.sock",
          "--config", "/etc/mortis-backup/docker"]
DOCKER_ENV = {"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"}
# Operator's Mac: Docker Desktop is shared with other work, so only this run's labeled
# container is ever touched; an empty daemon is not required there.
MAC_DOCKER = ("/usr/local/bin/docker", "/opt/homebrew/bin/docker",
              "/Applications/Docker.app/Contents/Resources/bin/docker")
SHARED_DAEMON = False
STAGE = "preflight"
PROJECT = "mortis-ai-production"
# Highest Flyway version the drill accepts. Bump it, and the checks below, with every new migration.
SCHEMA_VERSION = 30
REQUIRED_INDEXES = ("messages_content_trgm_idx", "conversations_latest_character_idx",
                    "message_images_expiry_idx", "chat_image_cleanup_due_idx", "message_images_conversation_idx",
                    "gallery_images_owner_created_idx", "gallery_image_cleanup_due_idx",
                    "characters_published_idx", "characters_copied_from_idx", "app_users_guests_idx")
CHAT_IMAGE_QUERY = "SELECT storage_key, file_size, thumbnail_size FROM public.message_images;"
GALLERY_QUERY = "SELECT storage_key, file_size, thumbnail_size FROM public.gallery_images;"
# Check restored application tables and columns alongside the migration history.
REQUIRED_TABLES = ("character_event_epochs", "character_progression_controls",
                   "character_turn_progression", "character_event_invitation_turns",
                   "character_romance_events", "message_images", "chat_image_cleanup",
                   "gallery_images", "gallery_image_cleanup", "daily_message_usage",
                   "guest_daily_usage", "guest_network_keys")
# Dropped by V26 with the removed character event feature.
RETIRED_TABLES = ("character_event_progress", "character_event_invitations", "character_event_scenes")
REQUIRED_COLUMNS = (("characters", "example_dialogues"),
                    ("chat_generations", "progression_enabled"),
                    ("character_relationships", "romance_enabled"),
                    ("character_relationships", "romance_disposition"),
                    ("character_relationships", "affection"), ("character_relationships", "romance_status"),
                    ("character_turn_progression", "affection_change"),
                    ("character_romance_events", "outcome"), ("character_romance_events", "request_id"),
                    ("character_relationships", "romance_style"), ("message_images", "message_id"),
                    ("message_images", "storage_key"), ("gallery_images", "owner_id"),
                    ("gallery_images", "storage_key"), ("daily_message_usage", "message_count"),
                    ("characters", "published_at"), ("characters", "copied_from_author"),
                    ("characters", "copied_from_id"))


def require(condition):
    if not condition:
        raise RuntimeError("Restore safety check failed")


def docker(*args, timeout=1800, **kwargs):
    return subprocess.run(DOCKER + list(args), check=True, stderr=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, timeout=timeout, env=DOCKER_ENV, **kwargs).stdout


def use_mac_docker_desktop():
    global DOCKER, DOCKER_ENV, SHARED_DAEMON
    require(sys.platform == "darwin")
    executable = next((path for path in MAC_DOCKER if os.path.isfile(path)), None)
    require(executable)
    DOCKER = [executable, "--context", "desktop-linux"]
    DOCKER_ENV = {"PATH": "/usr/bin:/bin:" + os.path.dirname(executable), "LANG": "C.UTF-8",
                  "HOME": os.path.expanduser("~")}
    SHARED_DAEMON = True


def unprivileged():
    require(os.geteuid() != 0)


def open_directory(path):
    """Anchor every component; reject symlink ancestors, including output parents."""
    path = Path(path).absolute()
    require(".." not in path.parts)
    fd = os.open("/", os.O_RDONLY | os.O_DIRECTORY)
    try:
        for name in path.parts[1:]:
            child = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            os.close(fd)
            fd = child
        return fd
    except BaseException:
        os.close(fd)
        raise


def relative_parent(root, parts):
    fd = os.dup(root)
    try:
        for name in parts[:-1]:
            child = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            os.close(fd)
            fd = child
        return fd
    except BaseException:
        os.close(fd)
        raise


def read_member(root, name):
    parts = PurePosixPath(name).parts
    parent = relative_parent(root, parts)
    try:
        fd = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
        try:
            require(stat.S_ISREG(os.fstat(fd).st_mode))
            return os.fdopen(fd, "rb")
        except BaseException:
            os.close(fd)
            raise
    finally:
        os.close(parent)


def extract(bundle, output):
    unprivileged()
    parent = open_directory(output.parent)
    root = None
    try:
        info = os.fstat(parent)
        require(info.st_uid == os.geteuid() and stat.S_IMODE(info.st_mode) == 0o700)
        os.mkdir(output.name, mode=0o700, dir_fd=parent)
        root = os.open(output.name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
        files, seen = set(), set()
        with tarfile.open(bundle, "r:") as archive:
            for member in archive:
                relative = PurePosixPath(member.name)
                require(not relative.is_absolute() and ".." not in relative.parts and relative.parts
                        and str(relative) == member.name.rstrip("/") and str(relative) not in seen)
                seen.add(str(relative))
                require(len(seen) <= 10004)
                require(relative.parts[0] in ("database.dump", "metadata.json", "checksums.json", "portraits", "deployment"))
                if relative.parts[0] == "deployment" and len(relative.parts) > 1:
                    require(len(relative.parts) == 2 and relative.parts[1] in ("compose.yaml", "Caddyfile", ".env"))
                if relative.parts[0] not in ("portraits", "deployment"):
                    require(len(relative.parts) == 1 and member.isfile())
                require(member.isdir() or member.isfile())
                destination = relative_parent(root, relative.parts)
                try:
                    if member.isdir():
                        os.mkdir(relative.parts[-1], mode=0o700, dir_fd=destination)
                    else:
                        fd = os.open(relative.parts[-1], os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                                     mode=0o600, dir_fd=destination)
                        with archive.extractfile(member) as source, os.fdopen(fd, "wb") as target:
                            shutil.copyfileobj(source, target, length=1024 * 1024)
                        files.add(str(relative))
                finally:
                    os.close(destination)
        with read_member(root, "checksums.json") as source:
            checksums = json.loads(source.read(4 * 1024**2))
        require(set(checksums) == files - {"checksums.json"})
        require({"database.dump", "metadata.json", "deployment/.env", "deployment/compose.yaml", "deployment/Caddyfile"}.issubset(files))
        for relative, expected in checksums.items():
            require(re.fullmatch(r"[0-9a-f]{64}", expected))
            with read_member(root, relative) as source:
                digest = hashlib.sha256()
                for chunk in iter(lambda: source.read(1024 * 1024), b""):
                    digest.update(chunk)
                require(digest.hexdigest() == expected)
        with read_member(root, "metadata.json") as source:
            metadata = json.loads(source.read(1024**2))
        require(metadata["format"] == 1 and metadata["project"] == PROJECT)
        require(stat.S_ISDIR(os.stat("portraits", dir_fd=root, follow_symlinks=False).st_mode))
        # Refuse a parent/name substitution even though writes remained anchored.
        info = os.stat(output.name, dir_fd=parent, follow_symlinks=False)
        require((info.st_dev, info.st_ino) == (os.fstat(root).st_dev, os.fstat(root).st_ino))
        return metadata
    finally:
        if root is not None:
            os.close(root)
        os.close(parent)


def wait_database(identity, seconds=90):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        status = json.loads(docker("inspect", identity, timeout=10))[0]["State"]
        require(status["Running"] and not status.get("OOMKilled"))
        try:
            # The entrypoint's temporary socket-only server cannot satisfy this.
            docker("exec", identity, "pg_isready", "-h", "127.0.0.1", "-t", "2",
                   "-U", "restore_operator", "-d", "mortis_restore", timeout=5)
            result = docker("exec", identity, "psql", "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1",
                            "-h", "127.0.0.1", "-U", "restore_operator", "-d", "mortis_restore",
                            "-c", "SELECT current_database();", timeout=5)
            if result.strip() == b"mortis_restore":
                return
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            pass
        time.sleep(min(1, max(0, deadline - time.monotonic())))
    raise TimeoutError("Database initialization timed out")


def assert_isolated():
    if SHARED_DAEMON:
        # No leftover drill container; cleanup below is limited to this run's label.
        leftover = docker("ps", "--all", "--quiet", "--filter", "label=mortis.restore-run").decode().split()
        if leftover:
            # IDs only: say why preflight stops; the operator decides whether to remove them.
            print("Leftover restore drill container(s): " + " ".join(leftover) +
                  ". Inspect and remove them (docker rm --force --volumes <id>) before drilling.", file=sys.stderr)
        require(not leftover)
        return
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


def verify_navigation_indexes(identity):
    names = ",".join(f"'{name}'" for name in REQUIRED_INDEXES)
    rows = query(identity, f"""SELECT count(*) FROM pg_catalog.pg_index i
        JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid
        WHERE c.relnamespace='public'::regnamespace AND c.relname IN ({names})
          AND i.indisvalid AND i.indisready
          AND (c.relname <> 'messages_content_trgm_idx'
               OR pg_catalog.pg_get_indexdef(i.indexrelid) LIKE '%USING gin (lower(%gin_trgm_ops)%');""")
    require(rows == [str(len(REQUIRED_INDEXES))])


def chat_image_files(rows, folder="chat-images"):
    for row in rows:
        key, original, thumbnail = row.rstrip("\n").split("|")
        require(re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", key))
        yield f"{folder}/{key}.img", int(original)
        if thumbnail:
            yield f"{folder}/{key}.thumb", int(thumbnail)


def check_chat_image_files(rows, media_directory, folder="chat-images"):
    missing = 0
    for name, size in chat_image_files(rows, folder):
        path = media_directory / name
        if not path.is_file() or path.stat().st_size != size:
            missing += 1
    return missing


def verify_chat_image_tar(rows, archive_path):
    expected = dict(chat_image_files(rows))
    found = set()
    with tarfile.open(archive_path, "r:") as archive:
        for member in archive:
            name = member.name.removeprefix("./")
            path = PurePosixPath(name)
            require(not path.is_absolute() and ".." not in path.parts and (member.isdir() or member.isfile()))
            if name in expected:
                require(name not in found and member.isfile() and member.size == expected[name])
                found.add(name)
    require(found == expected.keys())
    return len(found)


def drill(bundle, output, image, confirmed_host):
    global STAGE
    unprivileged()
    require(confirmed_host == socket.gethostname())
    require(re.fullmatch(r"[^\s]+@sha256:[0-9a-f]{64}", image))
    resolved = output.resolve()
    require(not any(resolved.is_relative_to(path) for path in
                    ("/opt/mortis-ai", "/var/lib/docker", "/var/lib/mortis-backup")))
    assert_isolated()
    STAGE = "extraction"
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
        STAGE = "database_readiness"
        wait_database(identity)
        STAGE = "database_restore"
        with (output / "database.dump").open("rb") as source:
            docker("exec", "-i", identity, "pg_restore", "--no-owner", "--no-privileges",
                   "--exit-on-error", "--single-transaction", "-h", "127.0.0.1", "-U", "restore_operator", "-d", "mortis_restore", stdin=source)
        STAGE = "data_verification"
        require(query(identity, "SELECT string_agg(version, ',' ORDER BY installed_rank) FROM flyway_schema_history WHERE success;") ==
                [",".join(str(i) for i in range(1, SCHEMA_VERSION + 1))])
        require(query(identity, "SELECT count(*) FROM flyway_schema_history WHERE NOT success;") == ["0"])
        require(query(identity, "SELECT state FROM installation_state WHERE singleton;") == ["COMPLETE"])
        require(query(identity, "SELECT count(*) FROM app_users WHERE role='ADMIN' AND status='ACTIVE';")[0] != "0")
        query(identity, "SELECT validate_workspace_ownership();")
        tables = ",".join(f"'{name}'" for name in REQUIRED_TABLES)
        require(query(identity, "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' "
                                f"AND table_name IN ({tables});") == [str(len(REQUIRED_TABLES))])
        columns = ",".join(f"('{table}','{column}')" for table, column in REQUIRED_COLUMNS)
        require(query(identity, "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' "
                                f"AND (table_name, column_name) IN ({columns});") == [str(len(REQUIRED_COLUMNS))])
        retired = ",".join(f"'{name}'" for name in RETIRED_TABLES)
        require(query(identity, "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' "
                                f"AND table_name IN ({retired});") == ["0"])
        verify_navigation_indexes(identity)
        missing = 0
        for row in query(identity, "SELECT storage_key || '|' || file_size FROM character_portraits;"):
            key, size = row.split("|")
            require(re.fullmatch(r"[0-9a-f-]{36}", key))
            portrait = output / "portraits" / (key + ".png")
            if not portrait.is_file() or portrait.stat().st_size != int(size):
                missing += 1
        missing_chat_files = check_chat_image_files(query(identity, CHAT_IMAGE_QUERY), output / "portraits")
        missing_gallery = check_chat_image_files(query(identity, GALLERY_QUERY), output / "portraits", "gallery")
        counts = query(identity, "SELECT (SELECT count(*) FROM app_users), (SELECT count(*) FROM characters), (SELECT count(*) FROM conversations), (SELECT count(*) FROM messages);")
        report = {"database_restore": "passed", "flyway": f"V1-V{SCHEMA_VERSION}", "ownership": "passed",
                  "counts_accounts_characters_conversations_messages": counts,
                  "missing_or_wrong_size_portraits": missing, "missing_or_wrong_size_chat_image_files": missing_chat_files,
                  "missing_or_wrong_size_gallery_files": missing_gallery,
                  "source_started_at": metadata["started_at"]}
        (output / "restore-report.json").write_text(json.dumps(report, indent=2) + "\n")
        require(missing == 0 and missing_chat_files == 0 and missing_gallery == 0)
        print(f"Isolated restore passed: V{SCHEMA_VERSION}, ownership, portraits, chat images and gallery files verified.")
    finally:
        if identity:
            previous_stage = STAGE
            STAGE = "cleanup"
            inspect_owned(identity, run)
            docker("rm", "--force", "--volumes", identity)
            print("Owned isolated restore container removed.")
            STAGE = previous_stage


def interrupted(*_):
    raise InterruptedError("Interrupted")


if __name__ == "__main__":
    if sys.argv[1:2] == ["check-chat-tar"]:
        parser = argparse.ArgumentParser(description="Check V24+ SQL image references against a manual media-volume tar.")
        parser.add_argument("archive", type=Path)
        parser.add_argument("rows", type=Path, help="private psql -At output of storage_key, file_size, thumbnail_size")
        args = parser.parse_args(sys.argv[2:])
        try:
            with args.rows.open() as rows:
                count = verify_chat_image_tar(rows, args.archive)
            print(f"Verified {count} referenced chat image files.")
        except (ValueError, RuntimeError, OSError, tarfile.TarError):
            sys.exit("Chat image archive verification failed.")
        sys.exit(0)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--postgres-image", required=True)
    parser.add_argument("--confirm-isolated-host", required=True)
    parser.add_argument("--mac-docker-desktop", action="store_true",
                        help="run on the operator's Mac with Docker Desktop instead of an empty Linux daemon")
    args = parser.parse_args()
    if args.mac_docker_desktop:
        use_mac_docker_desktop()
    os.umask(0o077)
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGINT, interrupted)
    try:
        drill(args.bundle, args.output, args.postgres_image, args.confirm_isolated_host)
    except Exception as error:
        details = {"event": "failed", "program": "restore", "stage": STAGE,
                   "code": "interrupted" if isinstance(error, InterruptedError) else
                   "timeout" if isinstance(error, (TimeoutError, subprocess.TimeoutExpired)) else "operation_failed"}
        if isinstance(error, subprocess.CalledProcessError):
            details["subprocess_exit"] = error.returncode
        print(json.dumps(details), file=sys.stderr)
        sys.exit(1)
