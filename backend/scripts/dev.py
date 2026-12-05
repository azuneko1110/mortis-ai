"""Build and run the backend against the repository's local Compose PostgreSQL."""
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
import uuid

BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parent
COMPOSE = ["docker", "compose", "--env-file", "/dev/null", "-f", str(ROOT / "compose.yaml")]
JAR = ["java", "-jar", "target/mortis-ai-backend-0.0.1-SNAPSHOT.jar"]


def output(*args, **kwargs):
    return subprocess.check_output(args, text=True, **kwargs).strip()


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def db(*args):
    return [*COMPOSE, "exec", "-T", "postgres", *args]


def checkpoint(user, name):
    clients = output(*db("psql", "-XAtqw", "-U", user, "-d", name, "-v", "ON_ERROR_STOP=1", "-c",
                        "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() "
                        "AND backend_type='client backend' AND pid<>pg_backend_pid()"))
    require(clients == "0", "Stop the local backend and other database clients, then rerun make dev.")
    portraits = Path(os.environ.get("PORTRAIT_STORAGE_DIR") or "./.mortis-ai/portraits").resolve()
    parent = ROOT / "backups"
    require(not parent.resolve().is_relative_to(portraits), "Keep the backup directory outside portrait storage.")
    parent.mkdir(mode=0o700, exist_ok=True)
    dest = Path(tempfile.mkdtemp(prefix="dev-", dir=parent))
    print(f"Creating local migration backup in {dest}", flush=True)
    with (dest / "database.dump").open("xb") as stream:
        subprocess.run(db("pg_dump", "-Fc", "-w", "-U", user, "-d", name), stdout=stream, check=True)
    # The portrait directory is created lazily on the first upload.
    with tarfile.open(dest / "portraits.tar", "x") as archive:
        if portraits.exists():
            archive.add(portraits, arcname=".")
    # Restore into a fresh database on this local server before changing the original.
    drill = "mortis_dev_restore_" + uuid.uuid4().hex
    subprocess.run(db("createdb", "-w", "-U", user, "-T", "template0", drill), check=True)
    try:
        with (dest / "database.dump").open("rb") as stream:
            subprocess.run(db("pg_restore", "--exit-on-error", "--single-transaction", "--no-owner",
                              "--no-privileges", "-U", user, "-d", drill), stdin=stream, check=True)
        psql = db("psql", "-XAtqw", "-U", user, "-d", drill, "-v", "ON_ERROR_STOP=1")
        output(*psql, "-c", "SELECT validate_workspace_ownership()")
        rows = output(*psql, "-c", "SELECT storage_key, file_size FROM character_portraits")
        with tarfile.open(dest / "portraits.tar", "r") as archive:
            sizes = {Path(item.name).as_posix(): item.size for item in archive if item.isfile()}
        for row in rows.splitlines():
            key, size = row.split("|")
            require(sizes.get(key + ".png") == int(size), "Portrait backup is incomplete. Local migration stopped.")
    finally:
        subprocess.run(db("dropdb", "-w", "-U", user, drill), check=True)
    print("Local database and portrait backup verified.", flush=True)


def main():
    os.chdir(BACKEND)
    host = os.environ.get("DB_HOST") or "127.0.0.1"
    name = os.environ.get("DB_NAME") or "mortis_ai"
    user = os.environ.get("DB_USER")
    require(host in ("localhost", "127.0.0.1") and name != "mortis_ai_production"
            and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", name) and user,
            "make dev requires a local development database and DB_USER.")
    endpoint = os.environ.get("DOCKER_HOST")
    if os.environ.get("DOCKER_CONTEXT") or not endpoint:
        endpoint = output("docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
    require(endpoint.startswith("unix://"), "make dev requires a local Docker socket.")
    # Pin the checked endpoint even when both DOCKER_CONTEXT and DOCKER_HOST were exported.
    os.environ.pop("DOCKER_CONTEXT", None)
    os.environ["DOCKER_HOST"] = endpoint
    model = json.loads(output(*COMPOSE, "config", "--format", "json"))
    require(model["name"] != "mortis-ai-production" and set(model["services"]) == {"postgres"},
            "Select the local development Compose project.")
    Path("target").mkdir(exist_ok=True)
    with Path("target/dev.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Another make dev is running in this checkout.") from None
        subprocess.run([*COMPOSE, "up", "-d", "--wait", "postgres"], check=True)
        binding = output(*COMPOSE, "port", "postgres", "5432")
        require(re.fullmatch(r"127\.0\.0\.1:[0-9]+", binding), "Expected a loopback-only Compose PostgreSQL port.")
        target = f"{binding}/{name}"
        os.environ.update(SPRING_DATASOURCE_URL="jdbc:postgresql://" + target,
                          SPRING_DATASOURCE_USERNAME=user, SPRING_DATASOURCE_PASSWORD=os.environ["DB_PASSWORD"],
                          APP_HOST="127.0.0.1", SESSION_COOKIE_SECURE="false")
        subprocess.run(["./mvnw", "-q", "-DskipTests", "package"], check=True)

        def installer(command, *flags, **options):
            return subprocess.run([*JAR, "--installation-command=" + command, "--confirm-database=" + target,
                                   *flags], check=True, **options)

        tables = output(*db("psql", "-XAtqw", "-U", user, "-d", name, "-v", "ON_ERROR_STOP=1", "-c",
                            "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
                            "WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'"))
        ack = "--acknowledge-backup=true"
        if tables == "0":
            require(sys.stdin.isatty(), "Run make dev in a terminal to create the first administrator.")
            for command in ("prepare", "bootstrap", "backfill", "finalize"):
                installer(command, ack)
            installer("upgrade-schema", ack)
        else:
            plan = installer("plan-schema", stdout=subprocess.PIPE, text=True).stdout
            versions = re.search(r"^Schema plan: V(\d+) -> V(\d+)$", plan, re.M)
            require(versions, "Could not read the packaged migration plan.")
            if versions[1] != versions[2]:
                print(plan[versions.start():], flush=True)
                checkpoint(user, name)
                installer("upgrade-schema", ack)
        installer("verify-release-schema")
        os.set_inheritable(lock.fileno(), True)
        os.execvp(JAR[0], JAR)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(f"Local startup stopped (exit {error.returncode}). For an incomplete installation, "
                 "see backend/README.md under Explicit installation and upgrades.")
