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
import tempfile
import unittest
from unittest.mock import patch

DEPLOY = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("release", DEPLOY / "scripts/deploy-release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)

OLD = {s: {"ref": f"ghcr.io/azuneko1110/mortis-ai-{s}@sha256:" + "1"*64,
           "commit": release.BASELINE_COMMIT} for s in release.APPS}
OLD["backend"]["ref"] = release.BASELINE_BACKEND
NEW = {s: {"ref": f"ghcr.io/azuneko1110/mortis-ai-{s}@sha256:" + "2"*64,
           "commit": "b"*40} for s in release.APPS}
MANIFEST = {"run": release.SOURCE + "/actions/runs/123/attempts/1", "commit": "b"*40,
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
                                        "org.opencontainers.image.source": release.SOURCE,
                                        "org.opencontainers.image.revision": data["commit"]}}}
        self.rows = {}
        services = self.render(base / ".env")["services"]
        for s in release.SERVICES:
            ref = services[s]["image"]
            labels = {"com.docker.compose.project": release.PROJECT, "com.docker.compose.service": s,
                      "com.docker.compose.project.config_files": str(base / "compose.yaml"),
                      "com.docker.compose.config-hash": ref}
            self.rows[s] = {"Id": s, "Image": self.images.get(ref, {}).get("Id", s),
                            "Config": {"Image": ref, "Labels": labels, "Env": [f"{k}={v}" for k, v in services[s]["environment"].items()]},
                            "State": {"Status": "running", "StartedAt": "first", "Health": {"Status": "healthy"}},
                            "RestartCount": 0, "Mounts": []}
        for s, vol, dest in [("backend", "portraits", "/var/lib/mortis/portraits"),
                             ("postgres", "postgres_data", "/var/lib/postgresql/data"),
                             ("caddy", "caddy_data", "/data"), ("caddy", "caddy_config", "/config")]:
            self.rows[s]["Mounts"].append({"Type": "volume", "Name": f"{release.PROJECT}_{vol}", "Destination": dest, "Source": "/volumes/" + f"{release.PROJECT}_{vol}"})
        self.residual_verifier = False
        self.database_internal = True
        self.started, self.pulled, self.verified = [], [], []
        self.sql_result = "t"
        self.needs_migration = self.start_failure = self.unhealthy = self.broken_https = False
        self.extra_change = False

    def render(self, path):
        env = dict(line.split("=", 1) for line in path.read_text().splitlines() if line and not line.startswith("#"))
        services = {s: {"image": env[s.upper()+"_IMAGE"], "environment": {}} for s in release.APPS}
        services["backend"]["environment"] = {"DB_NAME": release.DATABASE, "DB_PORT": "5432",
                                              "DB_HOST": "postgres", "DB_PASSWORD": env["DB_PASSWORD"]}
        if getattr(self, "extra_change", False) and path != self.base / ".env":
            services["backend"]["environment"]["DB_PASSWORD"] = "unexpected change"
        services["frontend"]["environment"] = {"PUBLIC_ORIGIN": "https://mortisai.app"}
        services["installer"] = {"image": services["backend"]["image"]}
        services.update({s: {"image": s, "environment": {}} for s in ("postgres", "caddy")})
        return {"name": release.PROJECT, "services": services}

    def docker(self, *args, stage, stdin=None, **options):
        def check(condition):
            if not condition:
                raise AssertionError(f"Unexpected command at {stage}")
        if args[:2] == ("ps", "-aq"):
            if args[-1] == f"name=^/{release.VERIFIER}$":
                return "leftover" if self.residual_verifier else ""
            return "\n".join(self.rows)
        if args[:2] == ("network", "inspect"):
            name = args[2].removeprefix(release.PROJECT + "_")
            internal = self.database_internal if name == "database" else name == "application"
            return json.dumps([{"Name": args[2], "Driver": "bridge", "Internal": internal,
                                "Labels": {"com.docker.compose.project": release.PROJECT, "com.docker.compose.network": name},
                                "Containers": {self.rows[s]["Id"]: {} for s in ("backend", "postgres")}}])
        if args[:2] == ("volume", "inspect"):
            return json.dumps([{"Driver": "local", "Labels": {"com.docker.compose.project": release.PROJECT},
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
        check(args[:4] == ("compose", "-p", release.PROJECT, "--env-file"))
        model = self.render(Path(args[4]))
        check(args[5:7] == ("-f", str(self.base / "compose.yaml")))
        cmd = args[7:]
        if cmd == ("--profile", "maintenance", "config", "--format", "json"):
            return json.dumps(model)
        if cmd == ("--profile", "maintenance", "config", "--hash=*"):
            return "\n".join(s+" "+v["image"] for s, v in model["services"].items())
        if cmd[:2] == ("exec", "-T"):
            check("default_transaction_read_only=on" in cmd[3] and cmd[4] == "postgres"
                  and "flyway_schema_history" in stdin and "generate_series(1,19)" in stdin)
            return self.sql_result
        if cmd[:2] == ("-f", "-"):
            check(cmd[2:10] == ("--profile", "maintenance", "run", "--rm", "-T", "--no-deps", "--pull", "never"))
            check(cmd[10:13] == ("--name", release.VERIFIER, "installer") and len(cmd) == 15 and cmd[-1] == "--confirm-database=postgres:5432/mortis_ai_production")
            ref = json.loads(stdin)["services"]["installer"]["image"]
            expected = "verify-schema" if ref == release.BASELINE_BACKEND else "verify-release-schema"
            check(cmd[13] == "--installation-command="+expected)
            self.verified.append(ref)
            release.require(not self.needs_migration, "Flyway validation failed")
            return f"Installation {expected} succeeded. State: COMPLETE."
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
        for name in release.FILES:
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

    def test_paired_noop_uses_live_env_without_staging(self):
        with patch.object(release, "staged", side_effect=AssertionError), contextlib.redirect_stdout(io.StringIO()) as output:
            release.plan_release(self.host, self.base, OLD, release.APPS, False, expect_noop=True)
        self.assertEqual(output.getvalue().strip(), "Verified application changes: none")
        self.assertEqual(self.host.verified, [release.BASELINE_BACKEND])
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
        self.assertEqual(self.host.verified[-1], release.BASELINE_BACKEND)
        self.assertEqual(self.env.read_bytes(), self.original)
        with self.assertRaises(release.Refused):
            self.deploy(rollback=record["id"])

    def test_incompatible_rollback(self):
        self.deploy()
        self.host.sql_result = "f"
        with self.assertRaises(release.Refused):
            self.deploy(rollback=self.records()[0]["id"])
        self.assertEqual(self.host.started, list(release.APPS))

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
        self.host.sql_result = "f"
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
             patch.object(release, "BASE", self.base), \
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
        from subprocess import CompletedProcess
        with patch.object(release.subprocess, "run", return_value=CompletedProcess([], 1, SECRET, SECRET)):
            with self.assertRaisesRegex(release.Refused, "^registry: exit 1$"):
                release.execute(["unused"], "registry")
