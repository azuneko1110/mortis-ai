"""Run the actual release orchestration against temporary files and a strict Docker double."""
import contextlib
import fcntl
import os
import sys
import importlib.util
import io
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

DEPLOY = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("release", DEPLOY / "scripts/deploy-release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)

# Independent expectations for the installed production target.
PROJECT = "mortis-ai-production"
SOURCE = "https://github.com/azuneko1110/mortis-ai"
LEGACY_REF = "ghcr.io/azuneko1110/mortis-ai-backend@sha256:f014f60300f2ec136f2c6c173405d6608cb78e79157761ad1fa7a23770465871"
LEGACY_REVISION = "a8e2c45efbe625aab63a58871e7ba15f8ee51e64"
OLD = {s: {"ref": f"ghcr.io/azuneko1110/mortis-ai-{s}@sha256:" + "1"*64,
           "commit": LEGACY_REVISION} for s in release.APPS}
LEGACY = {"ref": LEGACY_REF, "commit": LEGACY_REVISION}
NEW = {s: {"ref": f"ghcr.io/azuneko1110/mortis-ai-{s}@sha256:" + "2"*64,
           "commit": "b"*40} for s in release.APPS}
MANIFEST = {"run": SOURCE + "/actions/runs/123/attempts/1", "commit": "b"*40,
            "images": {s.upper(): v["ref"] for s, v in NEW.items()}}
SECRET = "private-value-do-not-log"


class DockerFixture(release.Host):
    def __init__(self, base):
        super().__init__(base)
        self.images = {}
        for pair in [OLD, NEW]:
            for data in pair.values():
                ref = data["ref"]
                self.images[ref] = {"Id": ref.split("@")[1], "RepoDigests": [ref], "Os": "linux",
                                    "Architecture": "amd64", "Config": {"Labels": {
                                        "org.opencontainers.image.source": SOURCE,
                                        "org.opencontainers.image.revision": data["commit"]}}}
        self.rows = {}
        services = self.render(base / ".env")["services"]
        for s in release.SERVICES:
            ref = services[s]["image"]
            labels = {"com.docker.compose.project": PROJECT, "com.docker.compose.service": s,
                      "com.docker.compose.project.config_files": str(base / "compose.yaml"),
                      "com.docker.compose.config-hash": ref}
            self.rows[s] = {"Id": s, "Image": self.images.get(ref, {}).get("Id", s),
                            "Config": {"Image": ref, "Labels": labels, "Env": [f"{k}={v}" for k, v in services[s]["environment"].items()]},
                            "State": {"Status": "running", "StartedAt": "first", "Health": {"Status": "healthy"}},
                            "RestartCount": 0, "Mounts": []}
        for s, vol, dest in [("backend", "portraits", "/var/lib/mortis/portraits"),
                             ("postgres", "postgres_data", "/var/lib/postgresql/data"),
                             ("caddy", "caddy_data", "/data"), ("caddy", "caddy_config", "/config")]:
            self.rows[s]["Mounts"].append({"Type": "volume", "Name": f"{PROJECT}_{vol}", "Destination": dest, "Source": "/volumes/" + f"{PROJECT}_{vol}"})
        self.residual_verifier = False
        self.database_internal = True
        self.started, self.pulled, self.verified = [], [], []
        self.history = list(range(1, 24))
        self.schema_versions = {OLD["backend"]["ref"]: 23, NEW["backend"]["ref"]: 23, LEGACY_REF: 19}
        self.maintenance = []
        self.failed = False
        self.needs_migration = self.start_failure = self.unhealthy = self.broken_https = False
        self.extra_change = False

    def render(self, path):
        env = dict(line.split("=", 1) for line in path.read_text().splitlines() if line and not line.startswith("#"))
        services = {s: {"image": env[s.upper()+"_IMAGE"], "environment": {}} for s in release.APPS}
        services["backend"]["environment"] = {"DB_NAME": "mortis_ai_production", "DB_PORT": "5432",
                                              "DB_HOST": "postgres", "DB_PASSWORD": env["DB_PASSWORD"]}
        if getattr(self, "extra_change", False) and path != self.base / ".env":
            services["backend"]["environment"]["DB_PASSWORD"] = "unexpected change"
        services["frontend"]["environment"] = {"PUBLIC_ORIGIN": "https://mortisai.app"}
        services["installer"] = {"image": services["backend"]["image"]}
        services.update({s: {"image": s, "environment": {}} for s in ("postgres", "caddy")})
        return {"name": PROJECT, "services": services}

    def docker(self, *args, stage, stdin=None, **options):
        def check(condition):
            if not condition:
                raise AssertionError(f"Unexpected command at {stage}")
        if args[:2] == ("ps", "-aq"):
            if args[-1] == "name=^/mortis-ai-production-release-verifier$":
                return "leftover" if self.residual_verifier else ""
            return "\n".join(self.rows)
        if args[:2] == ("network", "inspect"):
            name = args[2].removeprefix(PROJECT + "_")
            internal = self.database_internal if name == "database" else name == "application"
            return json.dumps([{"Name": args[2], "Driver": "bridge", "Internal": internal,
                                "Labels": {"com.docker.compose.project": PROJECT, "com.docker.compose.network": name},
                                "Containers": {self.rows[s]["Id"]: {} for s in ("backend", "postgres")
                                               if self.rows[s]["State"]["Status"] == "running"}}])
        if args[:2] == ("volume", "inspect"):
            return json.dumps([{"Driver": "local", "Labels": {"com.docker.compose.project": PROJECT},
                                "Mountpoint": "/volumes/"+args[2]}])
        if args[0] == "inspect":
            return json.dumps([self.rows[s] for s in args[1:]])
        if args[:2] == ("image", "inspect"):
            release.require(args[2] in self.images, "Image unavailable")
            return json.dumps([self.images[args[2]]])
        if args[:3] == ("pull", "--platform", "linux/amd64"):
            self.pulled.append(args[3])
            release.require(args[3] in self.images, "Image missing in registry")
            return ""
        check(args[:4] == ("compose", "-p", PROJECT, "--env-file"))
        model = self.render(Path(args[4]))
        check(args[5:7] == ("-f", str(self.base / "compose.yaml")))
        cmd = args[7:]
        if cmd == ("--profile", "maintenance", "config", "--format", "json"):
            return json.dumps(model)
        if cmd == ("--profile", "maintenance", "config", "--hash=*"):
            return "\n".join(s+" "+v["image"] for s, v in model["services"].items())
        if cmd[:2] == ("exec", "-T"):
            if "pg_stat_activity" in stdin:
                check(cmd[2] == "postgres")
                return "0"
            check("default_transaction_read_only=on" in cmd[3] and cmd[4] == "postgres"
                  and "current_database()='mortis_ai_production' AND current_schema()='public'" in stdin
                  and "current_setting('server_version_num')::int / 10000=17" in stdin
                  and "public.flyway_schema_history" in stdin and "bool_and(success AND checksum IS NOT NULL AND type='SQL')" in stdin)
            if "generate_series(1,19)" in stdin:
                end = 19
            else:
                check("generate_series(1,(SELECT count(*)::int FROM public.flyway_schema_history))" in stdin)
                end = len(self.history)
            return "t" if self.history == list(range(1, end + 1)) and not self.failed else "f"
        if cmd[:2] == ("-f", "-"):
            check(cmd[2:10] == ("--profile", "maintenance", "run", "--rm", "-T", "--no-deps", "--pull", "never"))
            check(cmd[10:13] == ("--name", "mortis-ai-production-release-verifier", "installer")
                  and cmd[14] == "--confirm-database=postgres:5432/mortis_ai_production")
            ref = json.loads(stdin)["services"]["installer"]["image"]
            target = self.schema_versions[ref]
            if cmd[13] == "--installation-command=plan-schema":
                check(len(cmd) == 15)
                pending = "".join(f"Pending SQL: V{i}__add_setting.sql\nSELECT {i};\n"
                                  for i in range(len(self.history) + 1, target + 1))
                return (f"Schema plan: V{len(self.history)} -> V{target}\n{pending}End schema plan\n"
                        "Installation plan-schema succeeded. State: COMPLETE.")
            if cmd[13] == "--installation-command=upgrade-schema":
                check(cmd[15:] == ("--acknowledge-backup=true",))
                check(self.maintenance == ["stop", "checkpoint", "restore"])
                self.maintenance.append("upgrade")
                self.history = list(range(1, target + 1))
                return "Installation upgrade-schema succeeded. State: COMPLETE."
            check(len(cmd) == 15)
            expected = "verify-schema" if ref == LEGACY_REF else "verify-release-schema"
            check(cmd[13] == "--installation-command="+expected)
            self.verified.append(ref)
            release.require(not self.needs_migration and self.history == list(range(1, target + 1)), "Flyway validation failed")
            return f"Installation {expected} succeeded. State: COMPLETE."
        if cmd == ("stop", "frontend", "backend"):
            self.maintenance.append("stop")
            for s in release.APPS:
                self.rows[s]["State"]["Status"] = "exited"
            return ""
        if cmd[0] == "up":
            check(cmd[1:-1] == ("-d", "--no-deps", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "180"))
            s = cmd[-1]
            check(s in release.APPS)
            self.started.append(s)
            release.require(s != self.start_failure, "Startup failed")
            ref = model["services"][s]["image"]
            row = self.rows[s]
            row["Config"]["Image"] = ref
            row["Config"]["Labels"]["com.docker.compose.config-hash"] = ref
            row["Image"] = self.images[ref]["Id"]
            row["State"]["Status"] = "running"
            row["Id"] += "-recreated"
            if self.unhealthy:
                row["State"]["Health"]["Status"] = "unhealthy"
            return ""
        raise AssertionError("Unexpected Docker operation: "+stage)

    def https(self):
        release.require(not (self.broken_https and self.started), "HTTPS probe failed")


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        captured = io.StringIO()
        streams = contextlib.ExitStack()
        streams.enter_context(contextlib.redirect_stdout(captured))
        streams.enter_context(contextlib.redirect_stderr(captured))
        self.addCleanup(self.assertNotInSecret, captured)
        self.addCleanup(streams.close)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        for name in ("compose.yaml", "Caddyfile"):
            shutil.copyfile(DEPLOY / name, self.base / name)
        self.env = self.base / ".env"
        self.original = ("# unrelated settings\r\nDB_PASSWORD="+SECRET+"\r\n"+
                         "".join(f"{s.upper()}_IMAGE={OLD[s]['ref']}\r\n" for s in release.APPS)).encode()
        self.env.write_bytes(self.original)
        self.env.chmod(0o600)
        self.host = DockerFixture(self.base)
        self.manifest = self.base / "release.json"
        self.manifest.write_text(json.dumps(MANIFEST))

    def assertNotInSecret(self, stream):
        self.assertNotIn(SECRET, stream.getvalue())

    def deploy(self, only=release.APPS, apply=True, rollback=None):
        pair = release.manifest(self.manifest) if not rollback else None
        release.plan_release(self.host, self.base, pair, only, apply, rollback)

    def records(self):
        files = list((self.base / ".releases").glob("*.json"))
        self.assertNotIn(SECRET, "".join(f.read_text() for f in files))
        return [json.loads(f.read_text()) for f in files]

    def test_frontend_only_preserves_backend_and_environment_bytes(self):
        self.deploy(["frontend"])
        self.assertEqual(self.host.started, ["frontend"])
        self.assertEqual(self.env.read_bytes(), self.original.replace(OLD["frontend"]["ref"].encode(), NEW["frontend"]["ref"].encode()))
        self.assertEqual(self.host.verified, [NEW["backend"]["ref"], OLD["backend"]["ref"]])
        self.assertEqual(self.env.stat().st_mode & 0o777, 0o600)

    def test_backend_only(self):
        self.deploy(["backend"])
        self.assertEqual(self.host.started, ["backend"])
        self.assertEqual(self.host.pulled, [NEW["backend"]["ref"]])

    def test_paired_and_idempotent(self):
        self.deploy()
        self.assertEqual(self.records()[0]["previous"], OLD)
        self.deploy()
        self.assertEqual(self.host.started, list(release.APPS))
        self.assertEqual(len(self.host.pulled), 2)

    def test_preflight(self):
        self.deploy(apply=False)
        self.assertEqual(self.host.started + self.host.pulled, [])
        self.assertEqual(self.host.verified, [NEW["backend"]["ref"]])
        self.assertEqual(self.env.read_bytes(), self.original)
        self.assertFalse((self.base / ".releases").exists())
        self.assertFalse(list(self.base.glob(".env.release-*")))

    def migration_release(self, apply=True, failure=None):
        snapshot = "a" * 64
        def checkpoint():
            self.assertTrue(all(self.host.rows[s]["State"]["Status"] == "exited" for s in release.APPS))
            self.host.maintenance.append("checkpoint")
            return snapshot
        def recovery(version, identity=None):
            self.assertEqual(version, 23)
            if identity is not None:
                self.assertEqual(identity, snapshot)
                self.host.maintenance.append("restore")
                if failure == "restore":
                    raise release.Refused("Isolated restore failed")
        def confirm(action):
            if action.startswith("start") and failure == "writer approval":
                raise release.Refused("Stopped before writer startup")
        installer = self.host.installer
        def run_installer(backend, command):
            if command == "upgrade-schema" and failure == "migration":
                raise release.Refused("Migration failed")
            return installer(backend, command)
        self.host.schema_versions[NEW["backend"]["ref"]] = 25
        with patch.object(self.host, "checkpoint", side_effect=checkpoint), \
             patch.object(self.host, "recovery", side_effect=recovery), patch.object(release, "confirm", side_effect=confirm), \
             patch.object(self.host, "installer", side_effect=run_installer):
            release.plan_release(self.host, self.base, NEW, release.APPS, apply, with_migrations=True)

    def test_migration_preflight_only_shows_packaged_pending_sql(self):
        with contextlib.redirect_stdout(io.StringIO()) as output:
            self.migration_release(apply=False)
        self.assertIn("V23 -> V25", output.getvalue())
        self.assertIn("SELECT 25;", output.getvalue())
        self.assertFalse(self.host.maintenance or self.host.started or self.records())
        self.assertEqual(self.env.read_bytes(), self.original)

    def test_migrate_after_isolated_restore_and_restart_both_writers(self):
        self.migration_release()
        record, = self.records()
        self.assertEqual(record["status"], "healthy")
        self.assertEqual(record["maintenance"]["snapshot"], "a" * 64)
        self.assertEqual(self.host.maintenance, ["stop", "checkpoint", "restore", "upgrade"])
        self.assertEqual(self.host.started, ["backend", "frontend"])
        with self.assertRaisesRegex(release.Refused, "coordinated recovery"):
            self.deploy(rollback=record["id"])
        with patch.object(self.host, "checkpoint", side_effect=AssertionError):
            release.plan_release(self.host, self.base, NEW, release.APPS, True, with_migrations=True)
        self.assertEqual(self.host.started, ["backend", "frontend"])

    def test_failed_restore_keeps_apps_stopped_and_source_schema_intact(self):
        with self.assertRaisesRegex(release.Refused, "restore failed"):
            self.migration_release(failure="restore")
        self.assertEqual(self.host.history[-1], 23)
        self.assertEqual(self.env.read_bytes(), self.original)
        self.assertFalse(self.host.started)
        self.assertEqual(self.records()[0]["status"], "failed")

    def test_refused_writer_start_keeps_upgraded_db_and_old_env(self):
        with self.assertRaisesRegex(release.Refused, "before writer startup"):
            self.migration_release(failure="writer approval")
        self.assertEqual(self.host.history[-1], 25)
        self.assertEqual(self.env.read_bytes(), self.original)
        self.assertFalse(self.host.started)
        self.assertEqual(self.records()[0]["maintenance"]["phase"], "schema verified; writers stopped")

    def test_migration_failure_preserves_checkpoint_and_stopped_fleet(self):
        with self.assertRaisesRegex(release.Refused, "Migration failed"):
            self.migration_release(failure="migration")
        self.assertEqual(self.env.read_bytes(), self.original)
        self.assertFalse(self.host.started)
        record, = self.records()
        self.assertEqual(record["maintenance"]["snapshot"], "a" * 64)
        self.assertEqual(record["maintenance"]["phase"], "upgrading schema")
        self.assertTrue(all(item["status"] == "exited" for item in record["observed"].values()))

    def test_paired_noop_uses_live_env_without_staging(self):
        with patch.object(release, "staged", side_effect=AssertionError), contextlib.redirect_stdout(io.StringIO()) as output:
            release.plan_release(self.host, self.base, OLD, release.APPS, False, expect_noop=True)
        self.assertEqual(output.getvalue().strip(), "Verified application changes: none")
        self.assertEqual(self.host.verified, [OLD["backend"]["ref"]])
        self.assertFalse(self.host.started or self.host.pulled or self.records())

    def test_baseline_drift_stops_before_verifier(self):
        with self.assertRaisesRegex(release.Refused, "Baseline differs"):
            release.plan_release(self.host, self.base, NEW, release.APPS, False, expect_noop=True)
        self.assertFalse(self.host.verified or self.host.started or self.host.pulled)

    def test_dotenv_compose_controls_are_refused_before_render(self):
        self.env.write_bytes(self.original + b" export COMPOSE_REMOVE_ORPHANS=true\n")
        with patch.object(self.host, "model", side_effect=AssertionError), self.assertRaisesRegex(release.Refused, "control settings"):
            self.deploy(apply=False)

    def test_residual_verifier_detected_on_failure(self):
        original = self.host.compose
        def fail(*args, **kwargs):
            if "run" in args:
                self.host.residual_verifier = True
                raise release.Refused("timeout")
            return original(*args, **kwargs)
        with patch.object(self.host, "compose", side_effect=fail), self.assertRaisesRegex(release.Refused, "inspect before retry"):
            self.deploy(apply=False)
        self.assertFalse(self.host.started or self.host.pulled)

    def test_existing_verifier_stops_before_run(self):
        self.host.residual_verifier = True
        with self.assertRaisesRegex(release.Refused, "inspect before retry"):
            self.deploy(apply=False)
        self.assertFalse(self.host.verified)

    def test_external_database_network_stops_before_verifier(self):
        self.host.database_internal = False
        with self.assertRaisesRegex(release.Refused, "database network"):
            self.deploy(apply=False)
        self.assertFalse(self.host.verified)

    def test_restart_that_preserves_container_id_fails_the_recheck(self):
        verify = self.host.schema
        def restart_during_verification(backend):
            verify(backend)
            self.host.rows["frontend"]["RestartCount"] += 1
        with patch.object(self.host, "schema", side_effect=restart_during_verification), self.assertRaisesRegex(release.Refused, "running fleet changed"):
            release.plan_release(self.host, self.base, OLD, release.APPS, False, expect_noop=True)
        self.assertEqual(self.env.read_bytes(), self.original)

    def test_noop_rejects_partial_or_mutating_invocations(self):
        for extra in (["--only", "frontend"], ["--apply"]):
            with patch.object(sys, "argv", ["tool", "--manifest", "unused", "--expect-noop", *extra]), self.assertRaisesRegex(release.Refused, "paired manifest preflight"):
                release.main()

    def test_previous_release_recovery_revalidates_baseline(self):
        self.deploy()
        record = self.records()[0]
        self.deploy(rollback=record["id"])
        self.assertEqual(self.host.started, list(release.APPS)*2)
        self.assertEqual(self.host.verified[-1], OLD["backend"]["ref"])
        self.assertEqual(self.env.read_bytes(), self.original)
        with self.assertRaises(release.Refused):
            self.deploy(rollback=record["id"])

    def test_incompatible_rollback(self):
        self.deploy()
        self.host.history.pop()
        with self.assertRaises(release.Refused):
            self.deploy(rollback=self.records()[0]["id"])
        self.assertEqual(self.host.started, list(release.APPS))

    def test_rollback_to_legacy_image_on_current_schema_is_refused(self):
        self.deploy()
        record = self.records()[0]
        record["previous"]["backend"] = LEGACY
        (self.base / ".releases" / (record["id"] + ".json")).write_text(json.dumps(record))
        image = dict(self.host.images[OLD["backend"]["ref"]], RepoDigests=[LEGACY_REF])
        self.host.images[LEGACY_REF] = image
        active = self.env.read_bytes()
        with self.assertRaisesRegex(release.Refused, "V1-V19"):
            self.deploy(rollback=record["id"])
        self.assertEqual(self.env.read_bytes(), active)
        self.assertEqual(self.host.started, list(release.APPS))

    def test_schema_image_matrix(self):
        for version in (19, 22, 23):
            self.host.history = list(range(1, version + 1))
            for backend, expected in ((LEGACY, 19), (NEW["backend"], 23)):
                with self.subTest(version=version, expected=expected):
                    if version == expected:
                        self.host.schema(backend)
                    else:
                        with self.assertRaises(release.Refused):
                            self.host.schema(backend)

    def test_invalid_inputs(self):
        for field, value in (("commit", "main"), ("run", "https://example.com/1"),
                             ("images", {"BACKEND": OLD["backend"]["ref"], "FRONTEND": "evil:latest"})):
            with self.subTest(field=field), self.assertRaises(release.Refused):
                self.manifest.write_text(json.dumps({**MANIFEST, field: value}))
                self.deploy()
        self.manifest.write_text('{"commit":1,"commit":2}')
        with self.assertRaises(release.Refused):
            self.deploy()
        with self.assertRaises(release.Refused):
            self.deploy(rollback="../release.json")
        self.assertFalse(self.host.started)

    def reject_before_edit(self):
        with self.assertRaises(release.Refused):
            self.deploy()
        self.assertEqual(self.env.read_bytes(), self.original)
        self.assertFalse(self.host.started)

    def test_commit_mismatch(self):
        self.host.images[NEW["frontend"]["ref"]]["Config"]["Labels"]["org.opencontainers.image.revision"] = "c"*40
        self.reject_before_edit()

    def test_wrong_arch(self):
        self.host.images[NEW["backend"]["ref"]]["Architecture"] = "arm64"
        self.reject_before_edit()

    def test_missing_image(self):
        del self.host.images[NEW["frontend"]["ref"]]
        self.reject_before_edit()

    def test_wrong_schema(self):
        self.host.failed = True
        self.reject_before_edit()
        self.assertFalse(self.host.verified)

    def test_migration_required(self):
        self.host.needs_migration = True
        self.reject_before_edit()

    def test_unexpected_compose(self):
        (self.base / "compose.yaml").write_text("services: {}")
        self.reject_before_edit()
        self.assertFalse(self.host.pulled)

    def test_live_override(self):
        self.host.rows["frontend"]["Config"]["Labels"]["com.docker.compose.project.config_files"] += ",override.yml"
        self.reject_before_edit()

    def test_unintended_env_change(self):
        self.host.extra_change = True
        self.reject_before_edit()

    def test_mixed_state_report(self):
        self.host.start_failure = "frontend"
        with self.assertRaises(release.Refused):
            self.deploy()
        r, = self.records()
        self.assertEqual(r["status"], "failed")
        self.assertEqual(r["observed"]["frontend"]["ref"], OLD["frontend"]["ref"])
        self.assertEqual(r["observed"]["backend"]["ref"], NEW["backend"]["ref"])
        with self.assertRaises(release.Refused):
            self.deploy(rollback=r["id"])

    def test_bad_health(self):
        self.host.unhealthy = True
        with self.assertRaises(release.Refused):
            self.deploy(["backend"])
        self.assertEqual(self.records()[0]["observed"]["backend"]["health"], "unhealthy")

    def test_failed_https(self):
        self.host.broken_https = True
        with self.assertRaises(release.Refused):
            self.deploy()
        self.assertEqual(self.records()[0]["reason"], "HTTPS probe failed")

    def test_wrong_volume(self):
        self.host.rows["postgres"]["Mounts"][0]["Source"] = "/wrong/volume"
        self.reject_before_edit()

    def test_unexpected_runtime_environment(self):
        self.host.rows["backend"]["Config"]["Env"] = ["DB_PASSWORD=unexpected"]
        self.reject_before_edit()

    def test_initial_unhealthy(self):
        self.host.rows["frontend"]["State"]["Health"]["Status"] = "unhealthy"
        self.reject_before_edit()

    def test_wrong_host_and_concurrent_operation(self):
        with patch.object(sys, "argv", ["deploy-release.py", "--manifest", str(self.manifest)]), \
             patch.object(release.ProductionTarget, "base", self.base), \
             patch.object(release.pwd, "getpwuid") as user, \
             patch.object(release.socket, "gethostname") as hostname:
            user.return_value.pw_name = "deploy"
            hostname.return_value = "other-host"
            with self.assertRaisesRegex(release.Refused, "authorized deploy"):
                release.main()
            hostname.return_value = "mortis-ai-prod-01"
            fd = os.open(self.base, os.O_DIRECTORY)
            try:
                fcntl.flock(fd, fcntl.LOCK_EX)
                with self.assertRaisesRegex(release.Refused, "host lock"):
                    release.main()
            finally:
                os.close(fd)
        self.assertFalse(self.host.started)

    def test_identity_uses_kernel_hostname_and_effective_account(self):
        with patch.dict(os.environ, HOSTNAME="mortis-ai-prod-01", USER="deploy", LOGNAME="deploy"), \
             patch.object(sys, "argv", ["tool", "--manifest", str(self.manifest)]), \
             patch.object(release.socket, "gethostname") as hostname, \
             patch.object(release.os, "geteuid", return_value=12345), \
             patch.object(release.pwd, "getpwuid") as user, \
             patch.object(release, "manifest", side_effect=AssertionError("identity guard bypassed")):
            hostname.return_value = "mortis-ai-prod-01.local"
            user.return_value.pw_name = "deploy"
            with self.assertRaisesRegex(release.Refused, "authorized deploy"):
                release.main()
            hostname.return_value = "mortis-ai-prod-01"
            user.return_value.pw_name = "root"
            with self.assertRaisesRegex(release.Refused, "authorized deploy"):
                release.main()
            user.assert_called_once_with(12345)

    def test_deployment_root_must_be_canonical_owned_and_protected(self):
        self.assertEqual(release.ProductionTarget.base, Path("/opt/mortis-ai/deploy"))
        alias = self.base / "alias"
        alias.symlink_to(self.base, target_is_directory=True)
        with patch.object(sys, "argv", ["tool", "--manifest", str(self.manifest)]), \
             patch.object(release.socket, "gethostname", return_value="mortis-ai-prod-01"), \
             patch.object(release.pwd, "getpwuid") as user, patch.object(release, "manifest") as manifest:
            user.return_value.pw_name = "deploy"
            for path, mode in ((alias, 0o700), (self.base, 0o770)):
                self.base.chmod(mode)
                with patch.object(release.ProductionTarget, "base", path), \
                     self.assertRaisesRegex(release.Refused, "directory ownership"):
                    release.main()
            with patch.object(release.ProductionTarget, "base") as root:
                root.resolve.return_value = root
                root.stat.return_value.st_uid = -1
                root.stat.return_value.st_mode = 0o755
                with self.assertRaisesRegex(release.Refused, "directory ownership"):
                    release.main()
            manifest.assert_not_called()

    def test_standalone_cli_rejects_override_flags(self):
        installed = self.base / "tool" / "deploy-release.py"
        installed.parent.mkdir()
        shutil.copyfile(DEPLOY / "scripts/deploy-release.py", installed)
        command = [sys.executable, "-I", str(installed)]
        help_text = subprocess.check_output([*command, "--help"], cwd=installed.parent, text=True)
        for flag in ("--manifest", "--rollback", "--only", "--apply", "--expect-noop"):
            self.assertIn(flag, help_text)
        for flag in ("--target", "--base", "--compose-file", "--project", "--docker", "--database", "--user"):
            with self.subTest(flag=flag):
                result = subprocess.run([*command, "--manifest", "unused", flag, "other"],
                                        cwd=installed.parent, capture_output=True, text=True)
                self.assertEqual(result.returncode, 2)
                self.assertIn("unrecognized arguments", result.stderr)

    def test_inherited_environment_cannot_redirect_compose_or_https(self):
        overrides = {"COMPOSE_PROJECT_NAME": "other", "COMPOSE_FILE": "/other/compose.yaml",
                     "DOCKER_HOST": "tcp://other", "DOCKER_CONTEXT": "other", "DB_NAME": "other",
                     "DOMAIN": "other", "MORTIS_DEPLOY_TARGET": "other", "PATH": "/other/bin"}
        with patch.dict(os.environ, overrides), patch.object(release.subprocess, "run") as run:
            # Load afresh to cover overrides consumed during module initialization as well as at invocation.
            isolated = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(isolated)
            self.assertEqual(isolated.ProductionTarget.base, Path("/opt/mortis-ai/deploy"))
            run.return_value = subprocess.CompletedProcess([], 0, "200", "")
            host = isolated.Host(isolated.ProductionTarget.base)
            host.compose("ps", stage="inventory")
            host.https()
            docker, curl = run.call_args_list
            self.assertEqual(docker.args[0], ["/usr/bin/sudo", "-n", "-H", "/usr/bin/docker", "--host",
                             "unix:///var/run/docker.sock", "compose", "-p", PROJECT, "--env-file",
                             "/opt/mortis-ai/deploy/.env", "-f", "/opt/mortis-ai/deploy/compose.yaml", "ps"])
            self.assertEqual(curl.args[0], ["/usr/bin/curl", "--disable", "--noproxy", "*", "--proto", "=https",
                             "--resolve", "mortisai.app:443:127.0.0.1", "--max-time", "15", "--silent",
                             "--output", "/dev/null", "--write-out", "%{http_code}", "https://mortisai.app/login"])
            for call in (docker, curl):
                self.assertEqual(call.kwargs["env"], {"PATH": "/usr/bin:/bin", "LANG": "C",
                                 "HOME": release.pwd.getpwuid(os.geteuid()).pw_dir})

    def test_manifest_cli_defaults_to_full_preflight(self):
        with patch.object(sys, "argv", ["deploy-release.py", "--manifest", str(self.manifest)]), \
             patch.object(release.socket, "gethostname", return_value="mortis-ai-prod-01"), \
             patch.object(release.pwd, "getpwuid") as user, \
             patch.object(release.ProductionTarget, "base", self.base), \
             patch.object(release, "Host", return_value=self.host) as host:
            user.return_value.pw_name = "deploy"
            release.main()
        host.assert_called_once_with(self.base)
        self.assertEqual(self.host.verified, [NEW["backend"]["ref"]])
        self.assertFalse(self.host.started or self.host.pulled or self.records())
        self.assertEqual(self.env.read_bytes(), self.original)

    def test_config_pins_checked_before_compose(self):
        for name in ("Caddyfile", "compose.yaml"):
            path = self.base / name
            original = path.read_bytes()
            path.write_bytes(original + b"\n")
            with self.subTest(name=name), patch.object(self.host, "model", side_effect=AssertionError), \
                 self.assertRaisesRegex(release.Refused, "Unreviewed production"):
                self.deploy(apply=False)
            path.write_bytes(original)

    def test_model_requires_production_database_origin_and_project(self):
        model = self.host.model()
        backend = model["services"]["backend"]["environment"]
        frontend = model["services"]["frontend"]["environment"]
        for obj, key in ((model, "name"), (backend, "DB_HOST"), (backend, "DB_PORT"), (backend, "DB_NAME"),
                         (frontend, "PUBLIC_ORIGIN"), (model["services"]["installer"], "image")):
            with self.subTest(key=key), patch.dict(obj, {key: "other"}), \
                 patch.object(self.host, "containers", side_effect=AssertionError), \
                 self.assertRaisesRegex(release.Refused, "Unexpected production"):
                self.host.snapshot(model)

    def test_image_requires_linux_canonical_digest_and_source(self):
        ref = NEW["frontend"]["ref"]
        image = self.host.images[ref]
        labels = image["Config"]["Labels"]
        for obj, change in ((image, {"Os": "windows"}), (image, {"RepoDigests": [OLD["frontend"]["ref"]]}),
                            (labels, {"org.opencontainers.image.source": "other"})):
            with patch.dict(obj, change), self.assertRaisesRegex(release.Refused, "digest, source or commit"):
                self.host.image("frontend", ref, NEW["frontend"]["commit"])

    def test_legacy_schema_exception_requires_both_digest_and_revision(self):
        host = release.Host(self.base)
        for backend, command in ((LEGACY, "verify-schema"),
                                 (dict(LEGACY, commit="b"*40), "verify-release-schema"),
                                 (dict(NEW["backend"], commit=LEGACY_REVISION), "verify-release-schema")):
            with self.subTest(backend=backend), patch.object(host, "require_verifier_absent"), \
                 patch.object(host, "compose", side_effect=["t", f"Installation {command} succeeded. State: COMPLETE."]) as compose:
                host.schema(backend)
                self.assertEqual(compose.call_args.args[-2:], ("--installation-command=" + command,
                                 "--confirm-database=postgres:5432/mortis_ai_production"))

    def test_interruption_after_env_replacement_keeps_failed_record_without_retry(self):
        with patch.object(self.host, "up", side_effect=KeyboardInterrupt) as up, \
             self.assertRaises(KeyboardInterrupt):
            self.deploy()
        up.assert_called_once_with("backend")
        record, = self.records()
        self.assertEqual(record["status"], "failed")
        self.assertEqual(record["previous"], OLD)
        self.assertEqual(record["target"], NEW)
        self.assertEqual({svc: item["ref"] for svc, item in record["observed"].items()},
                         {svc: item["ref"] for svc, item in OLD.items()})
        for item in NEW.values():
            self.assertIn(item["ref"].encode(), self.env.read_bytes())

    def test_concurrent_env_edit_is_preserved(self):
        edited = self.original + b"# operator change\n"
        render = self.host.model

        def concurrent_edit(envfile=None):
            if envfile is not None:
                self.env.write_bytes(edited)
            return render(envfile)

        with patch.object(self.host, "model", side_effect=concurrent_edit), self.assertRaises(release.Refused):
            self.deploy()
        self.assertEqual(self.env.read_bytes(), edited)
        self.assertFalse(self.host.started)

    def test_diagnostic_redaction(self):
        with patch.object(release.subprocess, "run", return_value=subprocess.CompletedProcess([], 1, SECRET, SECRET)):
            with self.assertRaisesRegex(release.Refused, "^registry: exit 1$"):
                release.execute(["unused"], "registry")
