#!/usr/bin/python3 -I
"""Opt-in real fixture test on a dedicated disposable Ubuntu 24.04 VM only."""

import argparse
import importlib.util
import json
import os
from pathlib import Path
import pwd
import re
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import uuid

ROOT = Path(__file__).resolve().parents[2]
APPROVAL = Path("/etc/mortis-backup-integration-approved.json")
DOCKER = ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock", "--config", "/etc/mortis-backup/docker"]
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "HOME": "/root", "LANG": "C.UTF-8"}


def require(value):
    if not value:
        raise RuntimeError("Fixture safety check failed")


def run(args, timeout=1800, **kwargs):
    return subprocess.run(args, env=ENV, check=True, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, timeout=timeout, **kwargs).stdout


def docker(*args, **kwargs):
    return run(DOCKER + list(args), **kwargs)


def host_preflight(confirmed):
    # NO Docker discovery, repository access or mutations before independent host approval.
    require(os.geteuid() == 0 and confirmed == socket.gethostname())
    info = APPROVAL.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and stat.S_IMODE(info.st_mode) == 0o600)
    approval = json.loads(APPROVAL.read_text())
    require(approval == {"purpose": "disposable-backup-test-vm", "hostname": confirmed,
                         "machine_id": Path("/etc/machine-id").read_text().strip(),
                         "allow_fixture_repository_init": True})
    for path in ("/opt/mortis-ai", "/etc/mortis-backup", "/var/lib/mortis-backup",
                 "/var/lib/mortis-backup-root", "/usr/local/lib/mortis-backup",
                 "/usr/local/bin/mortis-backup", "/usr/local/sbin/mortis-backup-collect",
                 "/etc/sudoers.d/mortis-backup", "/home/deploy"):
        require(not Path(path).exists() and not Path(path).is_symlink())
    try:
        pwd.getpwnam("deploy")
    except KeyError:
        pass
    else:
        raise RuntimeError("Test requires a fresh host without deploy account")
    require(not docker("ps", "--all", "--quiet").strip())
    require(not docker("volume", "ls", "--quiet").strip())
    require(run(["/usr/bin/restic", "version"]).startswith(b"restic 0.16.4 "))
    require(docker("version", "--format", "{{.Server.Version}}").startswith(b"29."))


def install(source, target, mode=0o755):
    target = Path(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)
    target.chmod(mode)


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def exercise(base, project, postgres_image):
    run(["/usr/sbin/useradd", "--create-home", "--shell", "/bin/bash", "deploy"])
    account = pwd.getpwnam("deploy")
    as_deploy = ["/usr/sbin/runuser", "-u", "deploy", "--"]
    for path in (Path("/etc/mortis-backup/docker"), Path("/usr/local/lib/mortis-backup")):
        path.mkdir(parents=True, exist_ok=True)
        path.chmod(0o755)
    Path("/etc/mortis-backup").chmod(0o755)
    for name in ("/var/lib/mortis-backup", "/var/lib/mortis-backup-root"):
        Path(name).mkdir(mode=0o700)
    os.chown("/var/lib/mortis-backup", account.pw_uid, account.pw_gid)
    install(ROOT / "deploy/backup/safety.py", "/usr/local/lib/mortis-backup/safety.py", 0o644)
    code = base / "code"
    code.mkdir(mode=0o755)
    for name in ("collect.py", "backup.py", "restore-test.py"):
        install(ROOT / "deploy/backup" / name, code / name, 0o644)
    deployment = base / "deployment"
    deployment.mkdir(mode=0o700)
    (deployment / ".env").write_text("FIXTURE_ONLY=true\n")
    (deployment / "Caddyfile").write_text("# fixture; no HTTP service\n")
    local = base / "private"
    local.mkdir(mode=0o700)
    os.chown(local, account.pw_uid, account.pw_gid)
    password = local / "password"
    password.write_text(uuid.uuid4().hex + "\n")
    os.chown(password, account.pw_uid, account.pw_gid)
    environment = local / "restic.env"
    repository = local / "repository"
    environment.write_text(f"RESTIC_REPOSITORY={repository}\nRESTIC_PASSWORD_FILE={password}\n")
    os.chown(environment, account.pw_uid, account.pw_gid)
    restic = as_deploy + ["/usr/bin/restic", "--repo", str(repository), "--password-file", str(password)]
    # Sole init: a newly created private LOCAL fixture directory, never SFTP/production.
    initialized = [json.loads(line) for line in run(restic + ["init", "--json"]).splitlines()]
    expected = next(row["id"] for row in initialized if row.get("message_type") == "initialized")
    require(re.fullmatch(r"[0-9a-f]{64}", expected))
    Path("/etc/mortis-backup/policy.json").write_text(json.dumps({"expected_repository_id": expected,
        "max_staging_bytes": 64 * 1024**2, "min_free_bytes": 1024**3}))
    Path("/etc/mortis-backup/policy.json").chmod(0o644)
    # Root-owned test adapters change fixed identities only inside this empty approved VM.
    # Production executables accept no fixture flags, environment overrides or extra sudo args.
    loader = "import importlib.util\nspec=importlib.util.spec_from_file_location('fixture', {!r})\nm=importlib.util.module_from_spec(spec)\nspec.loader.exec_module(m)\n"
    collector = Path("/usr/local/sbin/mortis-backup-collect")
    collector.write_text("#!/usr/bin/python3 -I\n" + loader.format(str(code / "collect.py")) +
        f"m.PROJECT={project!r}\nm.DEPLOY=m.Path({str(deployment)!r})\nm.PORTRAITS=m.Path('/var/lib/docker/volumes/{project}_portraits/_data')\nm.main()\n")
    collector.chmod(0o755)
    runner = Path("/usr/local/bin/mortis-backup")
    runner.write_text("#!/usr/bin/python3 -I\n" + loader.format(str(code / "backup.py")) +
        f"m.REPOSITORY={str(repository)!r}\nm.PASSWORD=m.Path({str(password)!r})\nm.ENV_FILE=m.Path({str(environment)!r})\nm.HOST=m.TAG={project!r}\nm.main()\n")
    runner.chmod(0o755)
    install(ROOT / "deploy/backup/mortis-backup.sudoers", "/etc/sudoers.d/mortis-backup", 0o440)
    run(["/usr/sbin/visudo", "-cf", "/etc/sudoers.d/mortis-backup"])
    for denied in (["/usr/bin/sudo", "-n", str(collector), "unexpected"], ["/usr/bin/sudo", "-n", "/usr/bin/docker", "ps"]):
        try:
            run(as_deploy + denied)
        except subprocess.CalledProcessError:
            pass
        else:
            raise RuntimeError("Unexpected sudo authorization")
    docker("pull", postgres_image)
    docker("pull", "ubuntu:24.04")
    config = {"name": project, "services": {}, "volumes": {"postgres_data": {}, "portraits": {}}}
    config["services"]["postgres"] = {"image": postgres_image, "environment": {
        "POSTGRES_DB": "mortis_restore", "POSTGRES_USER": "restore_operator", "POSTGRES_HOST_AUTH_METHOD": "trust"},
        "volumes": ["postgres_data:/var/lib/postgresql/data"],
        "healthcheck": {"test": ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "restore_operator", "-d", "mortis_restore"], "interval": "1s", "timeout": "3s", "retries": 90},
        "logging": {"driver": "none"}}
    for service in ("backend", "frontend", "caddy"):
        config["services"][service] = {"image": "ubuntu:24.04", "command": ["sleep", "infinity"], "logging": {"driver": "none"}}
    config["services"]["backend"].update({"environment": {"DB_HOST": "postgres", "DB_PORT": "5432", "DB_NAME": "mortis_restore", "DB_USER": "restore_operator"}, "volumes": ["portraits:/var/lib/mortis/portraits"]})
    compose = deployment / "compose.yaml"
    compose.write_text(json.dumps(config))
    docker("compose", "-f", str(compose), "up", "--detach", "--wait")
    postgres = docker("compose", "-f", str(compose), "ps", "--quiet", "postgres").decode().strip()
    require(re.fullmatch(r"[0-9a-f]{64}", postgres))
    recovery = load("recovery", code / "restore-test.py")
    recovery.docker = docker
    recovery.wait_database(postgres)
    def sql(value):
        return docker("exec", "-i", postgres, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", "restore_operator", "-d", "mortis_restore", input=value.encode())
    migrations = ROOT / "backend/src/main/resources/db"
    for version in range(1, 13):
        sql(next((migrations / "migration").glob(f"V{version}__*.sql")).read_text())
    sql("""INSERT INTO app_users(id,email,normalized_email,password_hash,display_name,role,status)
        VALUES('00000000-0000-0000-0000-000000000001','fixture@example.test','fixture@example.test',
        '{argon2}$argon2id$v=19$fixture-only-not-a-login','Fixture','ADMIN','ACTIVE');
        UPDATE installation_state SET initial_admin_id='00000000-0000-0000-0000-000000000001',
        state='BACKFILLED',bootstrapped_at=now(),backfilled_at=now();""")
    for location, version in (("ownership-finalization", 13), ("authentication", 14), ("migration", 15)):
        sql("BEGIN;\n" + next((migrations / location).glob(f"V{version}__*.sql")).read_text() + "\nCOMMIT;")
    # This fixture exercises real application DDL, not the Flyway migration engine/checksums.
    sql("""CREATE TABLE flyway_schema_history(installed_rank integer,version text,success boolean);
        INSERT INTO flyway_schema_history SELECT i,i::text,true FROM generate_series(1,15) i;
        INSERT INTO characters(id,name,owner_id,created_at,updated_at) VALUES
        ('00000000-0000-0000-0000-000000000002','Fixture','00000000-0000-0000-0000-000000000001',now(),now());
        INSERT INTO character_portraits(id,character_id,expression,storage_key,original_filename,content_type,file_size,width,height)
        VALUES('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000002','DEFAULT',
        '00000000-0000-0000-0000-000000000004','fixture.png','image/png',5,1,1);""")
    portrait = Path(f"/var/lib/docker/volumes/{project}_portraits/_data")
    portrait.chmod(0o700)
    os.chown(portrait, 10001, 10001)
    photo = portrait / "00000000-0000-0000-0000-000000000004.png"
    photo.write_bytes(b"image")
    os.chown(photo, 10001, 10001)
    before = (photo.stat().st_uid, photo.stat().st_mode)
    unit = project + "-backup"
    run(["/usr/bin/systemd-run", "--unit", unit, "--wait", "--property", "User=deploy", "--property", "Group=deploy",
         "--property", "Type=oneshot", "--property", "RemainAfterExit=yes",
         "--property", "MemoryAccounting=yes", "--property", "MemoryHigh=384M", "--property", "MemoryMax=512M",
         "--property", "MemorySwapMax=0", str(runner), "backup"])
    peak = run(["/usr/bin/systemctl", "show", unit, "--property", "MemoryPeak", "--value"]).decode().strip()
    require(peak.isdecimal() and 0 < int(peak) <= 512 * 1024**2)
    run(["/usr/bin/systemctl", "stop", unit])
    require((photo.stat().st_uid, photo.stat().st_mode) == before)
    record = json.loads(Path("/var/lib/mortis-backup/last-success.json").read_text())
    require(not Path("/var/lib/mortis-backup/work").exists())
    snapshot = record["snapshot_id"]
    bundle = local / "bundle.tar"
    bundle.write_bytes(run(restic + ["dump", snapshot, "/var/lib/mortis-backup/work/bundle.tar"]))
    os.chown(bundle, account.pw_uid, account.pw_gid)
    extracted = local / "extracted"
    extraction = loader.format(str(code / "restore-test.py")) + f"m.PROJECT={project!r}\nm.extract(m.Path({str(bundle)!r}),m.Path({str(extracted)!r}))\n"
    run(as_deploy + ["/usr/bin/python3", "-I", "-c", extraction])
    require((extracted / "deployment/.env").stat().st_uid == account.pw_uid)
    require((extracted / "deployment/.env").stat().st_mode & 0o777 == 0o600)
    fresh = docker("create", "--name", project + "-restore", "--label", "mortis.integration=" + project,
        "--network", "none", "--log-driver", "none", "--tmpfs", "/var/lib/postgresql/data:rw,nosuid,size=1g",
        "--env", "POSTGRES_USER=restore_operator", "--env", "POSTGRES_DB=mortis_restore",
        "--env", "POSTGRES_HOST_AUTH_METHOD=trust", postgres_image).decode().strip()
    try:
        docker("start", fresh)
        recovery.wait_database(fresh)  # Real fresh initialization; socket server must not pass.
        with (extracted / "database.dump").open("rb") as source:
            docker("exec", "-i", fresh, "pg_restore", "--exit-on-error", "--single-transaction", "--no-owner", "--no-privileges",
                   "-h", "127.0.0.1", "-U", "restore_operator", "-d", "mortis_restore", stdin=source)
        require(recovery.query(fresh, "SELECT count(*) FROM flyway_schema_history WHERE success;") == ["15"])
        require(recovery.query(fresh, "SELECT count(*) FROM character_portraits;") == ["1"])
        recovery.query(fresh, "SELECT validate_workspace_ownership();")
    finally:
        info = json.loads(docker("inspect", fresh))[0]
        require(info["Config"]["Labels"].get("mortis.integration") == project)
        docker("rm", "--force", "--volumes", fresh)
    run(as_deploy + [str(runner), "check-full"])
    return {"fixture_backup_restore": "passed", "memory_peak_bytes": peak,
            "postgres_image": postgres_image, "restic": "0.16.4", "sftp_tested": False,
            "flyway_engine_tested": False, "production_tested": False}


def cleanup(project):
    # Only identifiers bearing this run's label; never a global prune/reset.
    ids = docker("ps", "--all", "--quiet", "--filter", "label=com.docker.compose.project=" + project).decode().split()
    for identity in ids:
        info = json.loads(docker("inspect", identity))[0]
        require(info["Config"]["Labels"].get("com.docker.compose.project") == project)
        docker("rm", "--force", "--volumes", identity)
    for kind in ("volume", "network"):
        ids = docker(kind, "ls", "--quiet", "--filter", "label=com.docker.compose.project=" + project).decode().split()
        for identity in ids:
            info = json.loads(docker(kind, "inspect", identity))[0]
            require(info["Labels"].get("com.docker.compose.project") == project)
            docker(kind, "rm", identity)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--confirm-disposable-host", required=True)
    parser.add_argument("--postgres-image", default="pgvector/pgvector:0.8.7-pg17-trixie")
    args = parser.parse_args()
    host_preflight(args.confirm_disposable_host)
    os.umask(0o077)
    project = "mortis-backup-it-" + uuid.uuid4().hex[:12]
    # Approved host is disposable; installed test accounts/config remain for inspection.
    # Destroy the whole VM after the test, not individual system paths with broad rm.
    with tempfile.TemporaryDirectory(prefix=project + "-", dir="/var/tmp") as temporary:
        base = Path(temporary)
        base.chmod(0o711)
        try:
            result = exercise(base, project, args.postgres_image)
        finally:
            cleanup(project)
        print(json.dumps({**result, "owned_docker_cleanup": "passed", "dispose_test_vm": True}))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print('{"event":"integration_failed","action":"inspect_disposable_vm_privately"}', file=sys.stderr)
        sys.exit(1)
