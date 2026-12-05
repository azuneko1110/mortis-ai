#!/usr/bin/python3 -I
"""Operator-invoked Mortis release with optional coordinated database migration."""
import argparse
from contextlib import contextmanager, nullcontext
from copy import deepcopy
from datetime import datetime, timezone
import fcntl
import hashlib
import json
import os
from pathlib import Path
import pwd
import re
import socket
import stat
import subprocess
import sys
import tempfile
import uuid

# These service roles and backend-first activation order are release-engine invariants.
APPS = ("backend", "frontend")
SERVICES = ("postgres", "caddy", *APPS)


class ProductionTarget:
    """Reviewed production bindings. The CLI has no target selection or override."""

    hostname = "mortis-ai-prod-01"
    account = "deploy"
    base = Path("/opt/mortis-ai/deploy")
    project = "mortis-ai-production"
    docker_command = ("/usr/bin/sudo", "-n", "-H", "/usr/bin/docker", "--host",
                      "unix:///var/run/docker.sock")

    compose_file = "compose.yaml"
    file_pins = (
        (compose_file, "bc4acd4190fbf8994166d5de02dbf233159d34afc6315fb2fffb78017fafb6d2"),
        ("Caddyfile", "a2788ee18a64f6e17902aa1a3901b30bab410a8cac888078ce0e4cd384a7b168"),
    )
    volumes = (("backend", "portraits", "/var/lib/mortis/portraits"),
               ("postgres", "postgres_data", "/var/lib/postgresql/data"),
               ("caddy", "caddy_data", "/data"), ("caddy", "caddy_config", "/config"))
    networks = (("database", True), ("application", True), ("proxy", False), ("provider_egress", False))

    source = "https://github.com/azuneko1110/mortis-ai"
    image_prefix = "ghcr.io/azuneko1110/mortis-ai-"
    image_os = "linux"
    image_arch = "amd64"
    platform = f"{image_os}/{image_arch}"
    domain = "mortisai.app"
    origin = "https://" + domain

    db_host = "postgres"
    db_port = "5432"
    database = "mortis_ai_production"
    installer_database = f"{db_host}:{db_port}/{database}"
    psql_command = (f"exec psql -XqAtw -h /var/run/postgresql -p {db_port} -v ON_ERROR_STOP=1 "
                    '-U "$POSTGRES_USER" -d "$POSTGRES_DB"')
    verifier = project + "-release-verifier"
    # Only this exact deployed digest AND revision may use the pre-Phase-1 verifier.
    legacy_backend = "ghcr.io/azuneko1110/mortis-ai-backend@sha256:f014f60300f2ec136f2c6c173405d6608cb78e79157761ad1fa7a23770465871"
    legacy_revision = "a8e2c45efbe625aab63a58871e7ba15f8ee51e64"
    schema_sql = f"""SELECT current_database()='{database}' AND current_schema()='public'
          AND current_setting('server_version_num')::int / 10000=17
          AND (SELECT state='COMPLETE' FROM public.installation_state WHERE singleton)
          AND bool_and(success AND checksum IS NOT NULL AND type='SQL')
          AND array_agg(version ORDER BY installed_rank)=ARRAY(SELECT i::varchar FROM generate_series(1,{{version}}) i)
          FROM public.flyway_schema_history;"""


class Refused(Exception):
    """Only constant diagnostics or validated identifiers belong here."""


def require(condition, message):
    if not condition:
        raise Refused(message)


def matches(pattern, value):
    return isinstance(value, str) and re.fullmatch(pattern, value) is not None


def valid_ref(service, ref):
    return matches(re.escape(ProductionTarget.image_prefix) + service + r"@sha256:[0-9a-f]{64}", ref)


def unique_keys(items):
    obj = {}
    for key, value in items:
        require(key not in obj, "Duplicate JSON key")
        obj[key] = value
    return obj


def read_json(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as src:
        require(stat.S_ISREG(os.fstat(fd).st_mode), "Expected regular JSON file")
        raw = src.read(32769)
    require(len(raw) <= 32768, "Oversized JSON document")
    return json.loads(raw, object_pairs_hook=unique_keys)


def checked_pair(pair):
    require(isinstance(pair, dict) and set(pair) == set(APPS), "Invalid application pair")
    for svc, item in pair.items():
        require(isinstance(item, dict) and set(item) == {"ref", "commit"}
                and valid_ref(svc, item["ref"]) and matches("[a-f0-9]{40}", item["commit"]),
                "Invalid digest reference or source revision")
    return pair


def manifest(path):
    doc = read_json(path)
    require(isinstance(doc, dict) and set(doc) == {"commit", "images", "run"}
            and matches(re.escape(ProductionTarget.source) + r"/actions/runs/[1-9][0-9]*/attempts/[1-9][0-9]*", doc["run"])
            and isinstance(doc["images"], dict) and set(doc["images"]) == {"FRONTEND", "BACKEND"},
            "Expected the paired release.json from the canonical publisher")
    return checked_pair({s: {"ref": doc["images"][s.upper()], "commit": doc["commit"]} for s in APPS})


def patch_env(raw, previous, target):
    for svc in APPS:
        key = svc.upper().encode() + b"_IMAGE="
        pattern = rb"(?m)^" + key + rb"([^\r\n]*)(?=\r?$)"
        require(re.findall(pattern, raw) == [previous[svc]["ref"].encode()],
                f"Expected one plain, active {svc} image assignment in .env")
        raw = re.sub(pattern, key + target[svc]["ref"].encode(), raw)
    return raw


def sync_dir(path):
    fd = os.open(path, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


@contextmanager
def staged(path, content, gid):
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".env.release-" if path.name == ".env" else ".record-")
    tmp = Path(tmp)
    try:
        with os.fdopen(fd, "wb") as out:
            os.fchown(fd, -1, gid)
            out.write(content)
            out.flush()
            os.fsync(fd)
        yield tmp
    finally:
        tmp.unlink(missing_ok=True)


def save_record(path, record):
    with staged(path, (json.dumps(record, indent=2) + "\n").encode(), path.parent.stat().st_gid) as tmp:
        os.replace(tmp, path)
        sync_dir(path.parent)


def checked_files(base):
    for name, digest in ProductionTarget.file_pins:
        path = base / name
        require(not path.is_symlink() and hashlib.sha256(path.read_bytes()).hexdigest() == digest,
                f"Unreviewed production {name}; manual review required")
    info = (base / ".env").lstat()
    require(stat.S_ISREG(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o600
            and info.st_uid == os.geteuid() and info.st_nlink == 1, "Expected operator-owned private .env")
    return info


def execute(args, stage, *, stdin=None, timeout=90):
    # Keep Docker interpolation/proxy/config overrides and raw child output out of logs.
    env = {"PATH": "/usr/bin:/bin", "HOME": pwd.getpwuid(os.geteuid()).pw_dir, "LANG": "C"}
    try:
        result = subprocess.run(args, input=stdin or "", capture_output=True, text=True,
                                env=env, timeout=timeout, check=False)
    except subprocess.TimeoutExpired:
        raise Refused(f"{stage}: timed out; inspect state before retry") from None
    require(result.returncode == 0, f"{stage}: exit {result.returncode}")
    return result.stdout.strip()


class Host:
    def __init__(self, base):
        self.base = base

    def docker(self, *args, stage, **options):
        return execute([*ProductionTarget.docker_command, *args], stage, **options)

    def compose(self, *args, stage, envfile=None, **options):
        return self.docker("compose", "-p", ProductionTarget.project, "--env-file", str(envfile or self.base / ".env"),
                           "-f", str(self.base / ProductionTarget.compose_file), *args, stage=stage, **options)

    def model(self, envfile=None):
        return json.loads(self.compose("--profile", "maintenance", "config", "--format", "json",
                                       stage="render Compose configuration", envfile=envfile))

    def containers(self):
        ids = self.docker("ps", "-aq", "--no-trunc", "--filter",
                          f"label=com.docker.compose.project={ProductionTarget.project}",
                          "--filter", "label=com.docker.compose.oneoff=False", stage="inventory project").split()
        if not ids:
            return {}
        data = json.loads(self.docker("inspect", *ids, stage="inspect project containers"))
        rows = {}
        for item in data:
            labels = item["Config"]["Labels"]
            svc = labels["com.docker.compose.service"]
            require(svc in SERVICES and svc not in rows
                    and labels["com.docker.compose.project"] == ProductionTarget.project
                    and labels["com.docker.compose.project.config_files"] == str(self.base / ProductionTarget.compose_file),
                    "Unexpected Compose project, service, replica or override")
            rows[svc] = item
        return rows

    def image(self, svc, ref, expected=None):
        require(valid_ref(svc, ref), "Expected pinned application image")
        image, = json.loads(self.docker("image", "inspect", ref, stage=f"inspect cached {svc} image"))
        labels = image["Config"]["Labels"]
        revision = labels.get("org.opencontainers.image.revision")
        require(image["Os"] == ProductionTarget.image_os and image["Architecture"] == ProductionTarget.image_arch
                and ref in (image.get("RepoDigests") or [])
                and labels.get("org.opencontainers.image.source") == ProductionTarget.source
                and matches("[0-9a-f]{40}", revision) and (expected is None or revision == expected),
                f"{svc} platform, digest, source or commit mismatch")
        return {"ref": ref, "commit": revision}, image["Id"]

    def snapshot(self, model, stopped_writers=False):
        require(model["name"] == ProductionTarget.project and set(model["services"]) == {*SERVICES, "installer"},
                "Unexpected production Compose model")
        services = model["services"]
        env = services["backend"]["environment"]
        require(env["DB_HOST"] == ProductionTarget.db_host and env["DB_PORT"] == ProductionTarget.db_port
                and env["DB_NAME"] == ProductionTarget.database
                and services["frontend"]["environment"]["PUBLIC_ORIGIN"] == ProductionTarget.origin
                and services["installer"]["image"] == services["backend"]["image"], "Unexpected production target")
        rows = self.containers()
        require(set(rows) == set(SERVICES), "Incomplete production project")
        hashes = dict(line.split() for line in self.compose("--profile", "maintenance", "config", "--hash=*",
                                                            stage="compute current Compose hashes").splitlines())
        pair = {}
        for svc, row in rows.items():
            state, config = row["State"], row["Config"]
            if stopped_writers and svc in APPS:
                require(state["Status"] == "exited", f"{svc} must remain stopped")
            else:
                require(state["Status"] == "running" and (svc == "caddy" or state.get("Health", {}).get("Status") == "healthy"),
                        f"{svc} is not ready")
            require(config["Labels"].get("com.docker.compose.config-hash") == hashes[svc]
                    and config["Image"] == services[svc]["image"], f"{svc} has configuration drift")
            live_env = dict(value.split("=", 1) for value in config["Env"])
            require(all(live_env.get(key) == value for key, value in services[svc]["environment"].items()),
                    f"{svc} runtime environment differs from Compose")
            if svc in APPS:
                pair[svc], image_id = self.image(svc, config["Image"])
                require(image_id == row["Image"], f"{svc} running image identity mismatch")
        for svc, name, destination in ProductionTarget.volumes:
            mounts = [m for m in rows[svc]["Mounts"] if m["Destination"] == destination]
            require(len(mounts) == 1 and mounts[0]["Type"] == "volume"
                    and mounts[0]["Name"] == f"{ProductionTarget.project}_{name}",
                    f"Unexpected {svc} persistent mount")
            volume, = json.loads(self.docker("volume", "inspect", mounts[0]["Name"], stage=f"inspect {svc} volume"))
            require(volume["Driver"] == "local" and not volume.get("Options")
                    and volume["Labels"].get("com.docker.compose.project") == ProductionTarget.project
                    and volume["Mountpoint"] == mounts[0]["Source"], f"Unexpected {svc} volume identity")
        # Compose run can create missing project resources even with --no-deps.
        # Require the existing networks, including the exact database peers, first.
        for name, internal in ProductionTarget.networks:
            full = f"{ProductionTarget.project}_{name}"
            network, = json.loads(self.docker("network", "inspect", full, stage=f"inspect {name} network"))
            require(network["Name"] == full and network["Driver"] == "bridge" and network["Internal"] == internal
                    and network["Labels"].get("com.docker.compose.project") == ProductionTarget.project
                    and network["Labels"].get("com.docker.compose.network") == name,
                    f"Unexpected {name} network identity")
            if name == "database":
                peers = ("postgres",) if stopped_writers else ("postgres", "backend")
                require(set(network["Containers"]) == {rows[s]["Id"] for s in peers},
                        "Unexpected peers on the production database network")
        return pair, {s: (r["Id"], r["State"]["StartedAt"], r["RestartCount"]) for s, r in rows.items()}

    def pull(self, svc, ref):
        self.docker("pull", "--platform", ProductionTarget.platform, ref,
                    stage=f"pull approved {svc} digest", timeout=600)

    def schema(self, backend):
        # This additional live gate also protects the reviewed pre-Phase-1 V19 installer.
        legacy = backend == {"ref": ProductionTarget.legacy_backend, "commit": ProductionTarget.legacy_revision}
        # The selected image enforces its own target and all checksums. The old V19
        # installer only validates to its target, so it still needs an exact live pin.
        version = 19 if legacy else "(SELECT count(*)::int FROM public.flyway_schema_history)"
        result = self.compose("exec", "-T", "-e", "PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=15000",
                              "postgres", "sh", "-ec", ProductionTarget.psql_command,
                              stdin=ProductionTarget.schema_sql.format(version=version), stage="read live PostgreSQL/Flyway history")
        require(result == "t", "Expected complete PG17 public V1-V19 history" if legacy else
                "Expected contiguous successful PG17 public migration history")
        command = "verify-schema" if legacy else "verify-release-schema"
        self.installer(backend, command)

    def installer(self, backend, command):
        override = json.dumps({"services": {"installer": {"image": backend["ref"]}}})
        self.require_verifier_absent()
        try:
            result = self.compose("-f", "-", "--profile", "maintenance", "run", "--rm", "-T", "--no-deps",
                                  "--pull", "never", "--name", ProductionTarget.verifier, "installer",
                                  "--installation-command=" + command,
                                  "--confirm-database=" + ProductionTarget.installer_database,
                                  *(["--acknowledge-backup=true"] if command == "upgrade-schema" else []),
                                  stdin=override, stage=f"run release installer {command}",
                                  timeout=1800 if command == "upgrade-schema" else 90)
        finally:
            self.require_verifier_absent()
        require(f"Installation {command} succeeded. State: COMPLETE." in result.splitlines(),
                "Missing authoritative installer success; manual schema review required")
        return result

    def migration_plan(self, backend):
        result = self.installer(backend, "plan-schema")
        plan = re.search(r"^Schema plan: V(\d+) -> V(\d+)\n(.*?)^End schema plan$", result, re.M | re.S)
        require(plan, "Candidate installer did not return a schema plan")
        source, target = int(plan[1]), int(plan[2])
        scripts = re.findall(r"^Pending SQL: V(\d+)__[^/\r\n]+\.sql$", plan[3], re.M)
        require(target >= source >= 13 and [int(v) for v in scripts] == list(range(source + 1, target + 1)),
                "Candidate returned an incomplete schema plan")
        return source, target, plan[0]

    def stopped(self, model, previous, ids):
        pair, observed = self.snapshot(model, stopped_writers=True)
        require(pair == previous and observed == ids, "Fleet changed during database maintenance")
        result = self.compose("exec", "-T", "postgres", "sh", "-ec", ProductionTarget.psql_command,
                              stdin="SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() "
                                    "AND backend_type='client backend' AND pid<>pg_backend_pid();",
                              stage="confirm writers are disconnected")
        require(result == "0", "Other database clients are connected")

    def checkpoint(self):
        response = execute(["/usr/local/bin/mortis-backup", "checkpoint"], "capture off-host checkpoint", timeout=14400)
        event = json.loads(response.splitlines()[-1])
        require(event.get("event") == "checkpoint_complete" and matches("[a-f0-9]{64}", event.get("snapshot_id")),
                "Backup did not confirm a new checkpoint")
        return event["snapshot_id"]

    def recovery(self, source, snapshot=None):
        request = {"schema": source}
        if snapshot:
            request["snapshot"] = snapshot
        else:
            ready = execute(["/usr/local/bin/mortis-backup", "checkpoint-ready"], "check backup prerequisites")
            require(ready.splitlines()[-1:] == ["Checkpoint collector ready"], "Checkpoint collector unavailable")
        result = execute(["/usr/bin/ssh", "-T", "-oBatchMode=yes", "-oStrictHostKeyChecking=yes",
                          "-oClearAllForwardings=yes", "-oConnectTimeout=15", "mortis-recovery"],
                         "isolated checkpoint restore" if snapshot else "check recovery VM",
                         stdin=json.dumps(request), timeout=7200 if snapshot else 90)
        expected = "Verified checkpoint " + snapshot if snapshot else "Recovery ready"
        require(result.splitlines()[-1:] == [expected], "Recovery VM did not confirm the requested operation")

    def require_verifier_absent(self):
        ids = self.docker("ps", "-aq", "--no-trunc", "--filter", f"name=^/{ProductionTarget.verifier}$",
                          stage="check for residual verification container")
        require(not ids, f"Container {ProductionTarget.verifier} exists; inspect before retry")

    def up(self, svc):
        self.compose("up", "-d", "--no-deps", "--no-build", "--pull", "never", "--wait",
                     "--wait-timeout", "180", svc, stage=f"start and await healthy {svc}", timeout=210)

    def https(self):
        status = execute(["/usr/bin/curl", "--disable", "--noproxy", "*", "--proto", "=https",
                          "--resolve", f"{ProductionTarget.domain}:443:127.0.0.1", "--max-time", "15", "--silent",
                          "--output", "/dev/null", "--write-out", "%{http_code}", ProductionTarget.origin + "/login"],
                         "Caddy HTTPS login probe")
        require(status == "200", "Caddy HTTPS login probe did not return 200")

    def observed(self):
        rows = self.containers()
        out = {}
        for svc in APPS:
            if svc not in rows:
                out[svc] = "missing"
                continue
            row = rows[svc]
            ref = row["Config"]["Image"]
            out[svc] = {"ref": ref if valid_ref(svc, ref) else "unexpected",
                        "image_id": row["Image"], "status": row["State"]["Status"],
                        "health": row["State"].get("Health", {}).get("Status", "unknown")}
        return out


def private_directory(path):
    info = path.lstat()
    require(stat.S_ISDIR(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o700 and info.st_uid == os.geteuid(),
            "Expected a private operator-owned release history directory")


def confirm(action):
    require(sys.stdin.isatty(), "Migration apply needs an interactive operator terminal")
    require(input(f"Type {action} to continue: ") == action, "Operator stopped the maintenance release")


def migrate(host, model, previous, ids, target, plan, journal, record, verify_config):
    source, version, _ = plan
    confirm(f"migrate V{source} to V{version}")
    verify_config()
    require(host.snapshot(model) == (previous, ids), "Fleet changed before stopping writers")
    record["maintenance"] = {"from": source, "to": version, "phase": "stopping writers"}
    state = record["maintenance"]
    save_record(journal, record)
    host.compose("stop", "frontend", "backend", stage="stop application writers", timeout=180)
    host.stopped(model, previous, ids)
    snapshot = host.checkpoint()
    state.update(snapshot=snapshot, phase="restoring checkpoint")
    save_record(journal, record)
    print("Restoring checkpoint on the recovery VM:", snapshot, flush=True)
    host.recovery(source, snapshot)
    verify_config()
    host.stopped(model, previous, ids)
    require(host.migration_plan(target["backend"]) == plan, "Schema plan changed during maintenance")
    state["phase"] = "upgrading schema"
    save_record(journal, record)
    host.installer(target["backend"], "upgrade-schema")
    host.schema(target["backend"])
    state["phase"] = "schema verified; writers stopped"
    save_record(journal, record)
    confirm(f"start V{version} writers")
    verify_config()
    host.stopped(model, previous, ids)
    state["phase"] = "starting writers"
    save_record(journal, record)


def plan_release(host, base, release, only, apply, rollback=None, expect_noop=False, with_migrations=False):
    """Caller holds the exclusive deployment-directory lock through verification."""
    envpath = base / ".env"
    info = checked_files(base)
    initial = envpath.read_bytes()
    # The CLI also reads Compose control variables from --env-file. In particular,
    # COMPOSE_REMOVE_ORPHANS could make a one-off run remove unrelated containers.
    require(not re.search(rb"(?m)^[ \t]*(?:export[ \t]+)?['\"]?(?:COMPOSE_|DOCKER_)", initial),
            "Compose or Docker control settings in production .env require manual review")
    model = host.model()
    previous, ids = host.snapshot(model)
    history = base / ".releases"
    if history.exists() or history.is_symlink():
        private_directory(history)
    if rollback:
        require(matches("[a-f0-9]{32}", rollback), "Invalid release record ID")
        record = read_json(history / (rollback + ".json"))
        require("maintenance" not in record, "Schema-changing releases require coordinated recovery")
        require(record["id"] == rollback and record["status"] == "healthy" and
                checked_pair(record["target"]) == previous, "Rollback record does not match the healthy running pair")
        release = checked_pair(record["previous"])
    target = {svc: release[svc] if svc in only else previous[svc] for svc in APPS}
    changed = [svc for svc in APPS if target[svc] != previous[svc]]
    require(not expect_noop or not changed, "Baseline differs from the running pair; no-op preflight stopped")
    desired = patch_env(initial, previous, target)
    host.https()

    identity = uuid.uuid4().hex
    record = {"id": identity, "at": datetime.now(timezone.utc).isoformat(), "previous": previous,
              "target": target, "release": release, "rollback_of": rollback, "changed": changed,
              "status": "checking"}
    journal = history / (identity + ".json")
    if apply:
        history.mkdir(mode=0o700, exist_ok=True)
        private_directory(history)
        save_record(journal, record)
        print("Release record:", identity, flush=True)
    try:
        # Even for frontend-only selection, check its paired backend's schema contract.
        needed = set(only) | {"backend"}
        for svc in APPS:
            if svc in needed:
                item = release[svc]
                if apply and item != previous[svc]:
                    host.pull(svc, item["ref"])
                host.image(svc, item["ref"], item["commit"])
        plan = None
        if with_migrations:
            host.schema(previous["backend"])
            candidate = host.migration_plan(release["backend"])
            print(candidate[2], flush=True)
            if candidate[0] != candidate[1]:
                require("backend" in changed, "Schema upgrade requires a new backend image")
                host.recovery(candidate[0])
                plan = candidate
        if plan is None:
            host.schema(release["backend"])
            if target["backend"] != release["backend"]:
                host.schema(target["backend"])

        with (staged(envpath, desired, info.st_gid) if changed else nullcontext(envpath)) as tmp:
            expected = deepcopy(model)
            for svc in APPS:
                expected["services"][svc]["image"] = target[svc]["ref"]
            expected["services"]["installer"]["image"] = target["backend"]["ref"]
            require(host.model(tmp) == expected, "Staged configuration changes more than the selected images")
            def verify_config():
                rechecked = checked_files(base)
                require((info.st_ino, info.st_gid) == (rechecked.st_ino, rechecked.st_gid), "Active .env was replaced")
                require(envpath.read_bytes() == initial and host.model() == model and host.model(tmp) == expected,
                        "Configuration changed during preflight")

            verify_config()
            require(host.snapshot(model) == (previous, ids), "Configuration or running fleet changed during preflight")
            print("Verified application changes:", ", ".join(changed) or "none")
            if not apply:
                return
            restart = APPS if plan else changed
            if changed:
                record["status"] = "applying"
                save_record(journal, record)  # durable previous pair before the first live edit
                if plan:
                    migrate(host, model, previous, ids, target, plan, journal, record, verify_config)
                os.replace(tmp, envpath)
                sync_dir(base)
                require(host.model() == expected, "Published Compose model differs from preflight")
                for svc in restart:
                    host.up(svc)
            observed, after_ids = host.snapshot(expected)
            require(observed == target and all(after_ids[s] == ids[s] for s in SERVICES if s not in restart),
                    "Unexpected running images or replaced unselected service")
            host.https()
        record["status"] = "healthy"
        save_record(journal, record)
        print("Healthy application pair verified; release record:", identity)
    except (Exception, KeyboardInterrupt) as error:
        if apply:
            record["status"] = "failed"
            record["reason"] = str(error) if isinstance(error, Refused) else "interrupted or invalid local state"
            try:
                record["observed"] = host.observed()
            except Exception:
                record["observed"] = "unknown; inspect the project manually"
            print("Observed applications:", json.dumps(record["observed"]), file=sys.stderr)
            save_record(journal, record)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    inputs = parser.add_mutually_exclusive_group(required=True)
    inputs.add_argument("--manifest", type=Path, help="verified publisher release.json")
    inputs.add_argument("--rollback", metavar="RECORD_ID", help="restore previous pair from a completed release")
    parser.add_argument("--only", choices=APPS, help="deploy just this member of the published pair")
    parser.add_argument("--apply", action="store_true", help="pull selected release images and apply after all gates")
    parser.add_argument("--with-migrations", action="store_true", help="plan or apply a paired release with pending SQL")
    parser.add_argument("--expect-noop", action="store_true", help="preflight only; require the entire published pair to be running")
    args = parser.parse_args()
    require(not args.rollback or not args.only, "Rollback always restores the recorded pair")
    require(not args.expect_noop or not (args.apply or args.rollback or args.only),
            "--expect-noop requires a paired manifest preflight")
    require(not args.with_migrations or not (args.rollback or args.only or args.expect_noop),
            "--with-migrations requires a paired manifest")
    require(socket.gethostname() == ProductionTarget.hostname
            and pwd.getpwuid(os.geteuid()).pw_name == ProductionTarget.account,
            "Run from the authorized deploy account on mortis-ai-prod-01")
    base = ProductionTarget.base
    require(base.resolve() == base and base.stat().st_uid in (0, os.geteuid())
            and not base.stat().st_mode & 0o022,
            "Unexpected deployment directory ownership permissions or symlink")
    pair = manifest(args.manifest) if args.manifest else None
    # Directory inode is stable across atomic .env replacement; dry runs share this lock.
    lock = os.open(base, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Refused("Another release operation holds the host lock") from None
        plan_release(Host(base), base, pair, [args.only] if args.only else APPS, args.apply, args.rollback,
                     args.expect_noop, args.with_migrations)
    finally:
        os.close(lock)


if __name__ == "__main__":
    try:
        main()
    except Refused as error:
        sys.exit(f"Release stopped: {error}")
    except (OSError, ValueError, TypeError, KeyError, IndexError, KeyboardInterrupt):
        sys.exit("Release stopped: invalid local state, permissions, input, or interrupted operation; inspect the release record.")
