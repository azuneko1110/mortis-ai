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
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[2]
APPROVAL = Path("/etc/mortis-backup-integration-approved.json")
DOCKER = ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock", "--config", "/etc/mortis-backup/docker"]
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "HOME": "/root", "LANG": "C.UTF-8"}
MODULES = ("collect.py", "backup.py", "restore-test.py")
CODE_PROBE = """
import importlib.util, os, pathlib, sys
code = pathlib.Path(sys.argv[1])
assert os.geteuid() != 0
for path in (code, *code.parents):
    assert os.access(path, os.X_OK) and not os.access(path, os.W_OK)
for name in ('collect.py', 'backup.py', 'restore-test.py'):
    path = code / name
    assert os.access(path, os.R_OK) and not os.access(path, os.W_OK)
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
print('fixture-code-access-ok')
"""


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
    require(Path("/sys/fs/cgroup/cgroup.controllers").is_file())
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


def adapter_source(path, program, setup):
    """Keep fixture identity overrides inside the production-equivalent entry guard."""
    require(program in ("collector", "backup"))
    fallback = json.dumps({"event": "failed", "program": program,
                           "stage": "preflight", "code": "validation_failed"})
    setup = "".join("    " + line + "\n" for line in setup.splitlines())
    return f'''#!/usr/bin/python3 -I
import importlib.util
import signal
import sys

m = None
try:
    spec = importlib.util.spec_from_file_location("fixture", {str(path)!r})
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
{setup}    signal.signal(signal.SIGTERM, m.interrupted)
    signal.signal(signal.SIGINT, m.interrupted)
    m.main()
except Exception as error:
    print(m.SAFETY.diagnostic(error, {program!r}) if getattr(m, "SAFETY", None) else
          {fallback!r}, file=sys.stderr)
    sys.exit(1)
'''


def prepare_code(base):
    code = base / "code"
    code.mkdir(mode=0o755)
    code.chmod(0o755)  # mkdir's requested mode is masked by the private 0077 umask.
    for name in MODULES:
        install(ROOT / "deploy/backup" / name, code / name, 0o644)
    return code


def verify_code_access(code):
    for path in (code, *code.parents, *(code / name for name in MODULES)):
        info = path.lstat()
        require(info.st_uid == 0 and not info.st_mode & 0o022 and not stat.S_ISLNK(info.st_mode))
    require(run(["/usr/sbin/runuser", "-u", "deploy", "--", "/usr/bin/python3", "-I", "-B",
                 "-c", CODE_PROBE, str(code)]) == b"fixture-code-access-ok\n")


class TestUnit:
    """Own exactly one transient service; never infer completion from a client exit."""

    def __init__(self, project):
        require(re.fullmatch(r"mortis-backup-it-[0-9a-f]{12}", project))
        self.name = project + "-backup.service"
        self.description = "Mortis disposable fixture " + project
        self.attempted = False
        self.accepted = False
        self.cgroup = Path("/sys/fs/cgroup/system.slice") / self.name

    def state(self):
        properties = ("Id,LoadState,Transient,Description,ActiveState,SubState,Result,"
                      "ExecMainCode,ExecMainStatus,MainPID,ControlPID,ControlGroup,MemoryPeak")
        try:
            output = run(["/usr/bin/systemctl", "show", self.name, "--property", properties], timeout=10)
        except subprocess.CalledProcessError as error:
            output = error.stdout or b""
            if b"LoadState=not-found\n" not in output:
                raise
        return dict(line.split("=", 1) for line in output.decode().splitlines() if "=" in line)

    def owned(self, state):
        require(state.get("Id") == self.name and state.get("Transient") == "yes"
                and state.get("Description") == self.description)
        require(state.get("ControlGroup", "") in ("", "/system.slice/" + self.name))

    def empty_cgroup(self):
        try:
            events = dict(line.split() for line in (self.cgroup / "cgroup.events").read_text().splitlines())
        except FileNotFoundError:
            # A missing events file in an existing directory is not proof of exit.
            require(not self.cgroup.exists())
            return True  # systemd already removed the stopped cgroup.
        return events.get("populated") == "0"

    def start(self, runner):
        require(self.state().get("LoadState") == "not-found")
        # Track before submitting: a timed-out client may have created the unit.
        self.attempted = True
        run(["/usr/bin/systemd-run", "--unit", self.name, "--no-block",
             "--description", self.description, "--property", "User=deploy", "--property", "Group=deploy",
             "--property", "Type=oneshot", "--property", "RemainAfterExit=yes",
             "--property", "TimeoutStartSec=1800", "--property", "TimeoutStopSec=60",
             "--property", "KillMode=control-group", "--property", "SendSIGKILL=yes",
             "--property", "MemoryAccounting=yes", "--property", "MemoryHigh=384M",
             "--property", "MemoryMax=512M", "--property", "MemorySwapMax=0",
             str(runner), "backup"], timeout=30)
        self.accepted = True

    def wait(self, seconds=1800):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            state = self.state()
            self.owned(state)
            if state.get("ActiveState") == "active" and state.get("SubState") == "exited":
                require(state.get("Result") == "success" and state.get("ExecMainCode") == "1"
                        and state.get("ExecMainStatus") == "0"
                        and state.get("MainPID") == "0" and state.get("ControlPID") == "0")
                require(self.empty_cgroup())
                raw_peak = state.get("MemoryPeak", "")
                peak = None
                if raw_peak not in ("", "[not set]", "infinity", str(2**64 - 1)):
                    require(raw_peak.isdecimal() and 0 < int(raw_peak) <= 512 * 1024**2)
                    peak = int(raw_peak)
                return {"memory_peak_bytes": peak, "memory_peak_supported": peak is not None,
                        "service_result": state["Result"], "exec_main_code": 1, "exec_main_status": 0}
            require(state.get("ActiveState") == "activating" and state.get("Result") == "success")
            time.sleep(min(0.25, max(0, deadline - time.monotonic())))
        raise TimeoutError("Fixture service completion timed out")

    def stop(self, seconds=90):
        if not self.attempted:
            return
        state = self.state()
        if state.get("LoadState") == "not-found":
            # An unacknowledged start plus missing unit is ambiguous: preserve fixtures.
            require(self.accepted and self.empty_cgroup())
            return
        self.owned(state)
        run(["/usr/bin/systemctl", "stop", "--no-block", self.name], timeout=10)
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            state = self.state()
            if state.get("LoadState") == "not-found":
                require(self.empty_cgroup())
                return
            self.owned(state)
            if (state.get("ActiveState") in ("inactive", "failed")
                    and state.get("MainPID") == "0" and state.get("ControlPID") == "0"
                    and self.empty_cgroup()):
                return
            time.sleep(min(0.25, max(0, deadline - time.monotonic())))
        raise TimeoutError("Fixture service did not stop; dispose the VM")


def exercise(base, project, postgres_image, unit):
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
    code = prepare_code(base)
    verify_code_access(code)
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
    repository = local / "repository"
    repository.mkdir(mode=0o700)
    os.chown(repository, account.pw_uid, account.pw_gid)
    offsite = local / "offsite"
    # Off-host stand-in: a second local repository. Fixture keys are never sent anywhere.
    environment = local / "offsite.env"
    environment.write_text(f"RESTIC_REPOSITORY={offsite}\nAWS_ACCESS_KEY_ID={'f' * 32}\n"
                           f"AWS_SECRET_ACCESS_KEY={'e' * 64}\n")
    environment.chmod(0o600)
    os.chown(environment, account.pw_uid, account.pw_gid)
    restic = as_deploy + ["/usr/bin/restic", "--repo", str(repository), "--password-file", str(password)]
    # Sole inits: newly created private LOCAL fixture directories, never R2/production.
    initialized = [json.loads(line) for line in run(restic + ["init", "--json"]).splitlines()]
    expected = next(row["id"] for row in initialized if row.get("message_type") == "initialized")
    require(re.fullmatch(r"[0-9a-f]{64}", expected))
    run(as_deploy + ["/usr/bin/env", f"RESTIC_FROM_REPOSITORY={repository}", f"RESTIC_FROM_PASSWORD_FILE={password}",
                     "/usr/bin/restic", "--repo", str(offsite), "--password-file", str(password),
                     "init", "--copy-chunker-params"])
    offsite_id = json.loads(run(as_deploy + ["/usr/bin/restic", "--repo", str(offsite), "--password-file",
                                             str(password), "cat", "config"]))["id"]
    require(re.fullmatch(r"[0-9a-f]{64}", offsite_id) and offsite_id != expected)
    Path("/etc/mortis-backup/policy.json").write_text(json.dumps({"local_repository_id": expected,
        "offsite_repository_id": offsite_id, "max_staging_bytes": 64 * 1024**2, "min_free_bytes": 1024**3}))
    Path("/etc/mortis-backup/policy.json").chmod(0o644)
    # Root-owned test adapters change fixed identities only inside this empty approved VM.
    # Production executables accept no fixture flags, environment overrides or extra sudo args.
    loader = "import importlib.util\nspec=importlib.util.spec_from_file_location('fixture', {!r})\nm=importlib.util.module_from_spec(spec)\nspec.loader.exec_module(m)\n"
    collector = Path("/usr/local/sbin/mortis-backup-collect")
    collector.write_text(adapter_source(code / "collect.py", "collector",
        f"m.PROJECT={project!r}\nm.DEPLOY=m.Path({str(deployment)!r})\nm.PORTRAITS=m.Path('/var/lib/docker/volumes/{project}_portraits/_data')"))
    collector.chmod(0o755)
    runner = Path("/usr/local/bin/mortis-backup")
    runner.write_text(adapter_source(code / "backup.py", "backup",
        f"m.LOCAL_REPOSITORY=m.Path({str(repository)!r})\nm.OFFSITE_PATTERN={re.escape(str(offsite))!r}\n"
        f"m.PASSWORD=m.Path({str(password)!r})\nm.OFFSITE_ENV=m.Path({str(environment)!r})\nm.HOST=m.TAG={project!r}"))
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
    later = tuple(("migration", version) for version in range(15, recovery.SCHEMA_VERSION + 1))
    for location, version in (("ownership-finalization", 13), ("authentication", 14), *later):
        sql("BEGIN;\n" + next((migrations / location).glob(f"V{version}__*.sql")).read_text() + "\nCOMMIT;")
    # This fixture exercises real application DDL, not the Flyway migration engine/checksums.
    sql(f"""CREATE TABLE flyway_schema_history(installed_rank integer,version text,success boolean);
        INSERT INTO flyway_schema_history SELECT i,i::text,true FROM generate_series(1,{recovery.SCHEMA_VERSION}) i;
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
    unit.start(runner)
    evidence = unit.wait()
    unit.stop()
    require((photo.stat().st_uid, photo.stat().st_mode) == before)
    record = json.loads(Path("/var/lib/mortis-backup/last-success.json").read_text())
    require(not Path("/var/lib/mortis-backup/work").exists())
    snapshot = record["snapshot_id"]
    require(re.fullmatch(r"[0-9a-f]{64}", record.get("offsite_snapshot_id", "")))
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
    docker("start", fresh)
    recovery.wait_database(fresh)  # Real fresh initialization; socket server must not pass.
    with (extracted / "database.dump").open("rb") as source:
        docker("exec", "-i", fresh, "pg_restore", "--exit-on-error", "--single-transaction", "--no-owner", "--no-privileges",
               "-h", "127.0.0.1", "-U", "restore_operator", "-d", "mortis_restore", stdin=source)
    require(recovery.query(fresh, "SELECT count(*) FROM flyway_schema_history WHERE success;") == [str(recovery.SCHEMA_VERSION)])
    require(recovery.query(fresh, "SELECT count(*) FROM character_portraits;") == ["1"])
    recovery.query(fresh, "SELECT validate_workspace_ownership();")
    run(as_deploy + [str(runner), "check-full"])
    return {"fixture_backup_restore": "passed", **evidence,
            "postgres_image": postgres_image, "restic": "0.16.4", "offsite_copy_tested": True, "r2_tested": False,
            "flyway_engine_tested": False, "production_tested": False}


def cleanup(project):
    # Only identifiers bearing this run's label; never a global prune/reset.
    require(re.fullmatch(r"mortis-backup-it-[0-9a-f]{12}", project))
    for label in ("com.docker.compose.project", "mortis.integration"):
        ids = docker("ps", "--all", "--quiet", "--no-trunc", "--filter", "label=" + label + "=" + project).decode().split()
        for identity in ids:
            info = json.loads(docker("inspect", identity))[0]
            require(info["Id"] == identity and info["Config"]["Labels"].get(label) == project)
            docker("rm", "--force", "--volumes", identity)
    for kind in ("volume", "network"):
        ids = docker(kind, "ls", "--quiet", "--filter", "label=com.docker.compose.project=" + project).decode().split()
        for identity in ids:
            info = json.loads(docker(kind, "inspect", identity))[0]
            require(info["Labels"].get("com.docker.compose.project") == project)
            docker(kind, "rm", identity)


def interrupted(*_):
    raise InterruptedError("Fixture interrupted")


def finish(unit, project, base):
    # A second SIGINT/SIGTERM must not skip stop verification. SIGKILL still can.
    previous = {sig: signal.signal(sig, signal.SIG_IGN) for sig in (signal.SIGINT, signal.SIGTERM)}
    try:
        unit.stop()
        cleanup(project)
        shutil.rmtree(base)
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)


def run_fixture(project, postgres_image):
    unit = TestUnit(project)
    # No TemporaryDirectory finalizer: failed stop verification MUST retain files.
    # /var/lib also avoids writable /var/tmp ancestors for root-owned fixture code.
    base = Path(tempfile.mkdtemp(prefix=project + "-", dir="/var/lib"))
    try:
        base.chmod(0o711)
        result = exercise(base, project, postgres_image, unit)
    finally:
        finish(unit, project, base)
    return {**result, "owned_docker_cleanup": "passed", "dispose_test_vm": True}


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
    signal.signal(signal.SIGINT, interrupted)
    signal.signal(signal.SIGTERM, interrupted)
    print(json.dumps(run_fixture(project, args.postgres_image)))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print('{"event":"integration_failed","action":"inspect_disposable_vm_privately"}', file=sys.stderr)
        sys.exit(1)
