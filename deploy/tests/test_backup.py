"""Offline fixtures only: no subprocess may reach Docker, sudo, SSH or Restic."""

import contextlib
import datetime
import fcntl
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import socket
import subprocess
import tarfile
import tempfile
import types
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def module(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / "backup" / file)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


collect = module("collect", "collect.py")
backup = module("backup", "backup.py")
restore = module("restore", "restore-test.py")
SNAPSHOT = "a" * 64
CANDIDATE = "e" * 64
IMAGE = "pgvector/pgvector@sha256:" + "b" * 64


class BackupTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.base.chmod(0o700)
        self.stack = contextlib.ExitStack()
        self.addCleanup(self.stack.close)
        # Default-deny ALL real process execution, including accidentally unmocked calls.
        self.stack.enter_context(patch("subprocess.run", side_effect=AssertionError("Real process forbidden")))
        self.stack.enter_context(patch.object(backup, "STATE", self.base))
        self.stack.enter_context(patch.object(backup, "APPROVAL", self.base / "approval.json"))

    def fixture_archive(self, mutate=None):
        files = {"database.dump": b"PGDMPfixture", "deployment/.env": b"PRIVATE_FIXTURE=not-real\n",
                 "deployment/compose.yaml": b"name: fixture\n", "deployment/Caddyfile": b"fixture\n",
                 "portraits/" + "a" * 36 + ".png": b"image",
                 "metadata.json": json.dumps({"format": 1, "project": "mortis-ai-production",
                                               "started_at": "fixture", "services": {"postgres": {"repository_digests": [IMAGE]}}}).encode()}
        files["checksums.json"] = json.dumps({name: hashlib.sha256(data).hexdigest() for name, data in files.items()}).encode()
        if mutate:
            mutate(files)
        archive = self.base / "bundle.tar"
        with tarfile.open(archive, "w") as target:
            for directory in ("deployment", "portraits"):
                info = tarfile.TarInfo(directory)
                info.type = tarfile.DIRTYPE
                target.addfile(info)
            for name, data in files.items():
                info = tarfile.TarInfo(name)
                info.size = len(data)
                target.addfile(info, io.BytesIO(data))
        return archive

    def fake_collection(self, args, **kwargs):
        self.assertEqual(args, ["/usr/bin/sudo", "-n", "--", backup.COLLECTOR])
        kwargs["stdout"].write(b"fixture-complete-archive")
        return types.SimpleNamespace(returncode=0)

    def fake_restic(self, env, *args):
        if args[0] == "backup":
            self.tags = [args[i + 1] for i, arg in enumerate(args) if arg == "--tag"]
            self.assertIn("--json", args)
            self.assertEqual(args[args.index("--group-by") + 1], "host,paths")
            return json.dumps({"message_type": "summary", "snapshot_id": CANDIDATE})
        if args[0] == "tag":
            self.assertEqual(args, ("tag", "--add", "verified", "--remove", "candidate", CANDIDATE))
            self.tags.remove("candidate")
            self.tags.append("verified")
            return ""
        identity = CANDIDATE if len(args) == 3 else SNAPSHOT
        self.assertEqual(args[0], "snapshots")
        return json.dumps([{"id": identity, "hostname": backup.HOST, "tags": self.tags,
                            "paths": [str(self.base / "work/bundle.tar")]}])

    def test_success_requires_remote_snapshot_and_cleans_plaintext(self):
        with patch("subprocess.run", side_effect=self.fake_collection), patch.object(backup, "restic", side_effect=self.fake_restic):
            backup.backup({})
        self.assertFalse((self.base / "work").exists())
        self.assertEqual(json.loads((self.base / "last-success.json").read_text())["snapshot_id"], SNAPSHOT)
        self.assertEqual((self.base / "last-success.json").stat().st_mode & 0o777, 0o600)

    def test_collection_failure_never_invokes_restic(self):
        with patch("subprocess.run", side_effect=subprocess.CalledProcessError(1, "collector")), patch.object(backup, "restic") as restic:
            with self.assertRaises(subprocess.CalledProcessError):
                backup.backup({})
            restic.assert_not_called()
        self.assertFalse((self.base / "work").exists())
        self.assertFalse((self.base / "last-success.json").exists())

    def test_restic_partial_exit_is_failure_and_preserves_old_success(self):
        previous = self.base / "last-success.json"
        previous.write_text("previous-success")
        with patch("subprocess.run", side_effect=self.fake_collection), patch.object(backup, "restic", side_effect=subprocess.CalledProcessError(3, "restic")):
            with self.assertRaises(subprocess.CalledProcessError):
                backup.backup({})
        self.assertEqual(previous.read_text(), "previous-success")
        self.assertFalse((self.base / "work").exists())

    def test_missing_remote_snapshot_cannot_record_success(self):
        def restic(env, *args):
            return json.dumps({"message_type": "summary", "snapshot_id": SNAPSHOT}) if args[0] == "backup" else "[]"
        with patch("subprocess.run", side_effect=self.fake_collection), patch.object(backup, "restic", side_effect=restic):
            with self.assertRaises(RuntimeError):
                backup.backup({})
        self.assertFalse((self.base / "last-success.json").exists())
        self.assertFalse((self.base / "work").exists())

    def test_bad_backup_json_rejected(self):
        for value in ("", "{}", json.dumps({"message_type": "summary", "snapshot_id": "short"}),
                      json.dumps({"message_type": "error"}) + "\n" + json.dumps({"message_type": "summary", "snapshot_id": SNAPSHOT})):
            with self.subTest(value=value), self.assertRaises(RuntimeError):
                backup.snapshot_id(value)

    def test_snapshot_metadata_must_match_run_host_and_path(self):
        good = {"id": SNAPSHOT, "hostname": backup.HOST, "tags": [backup.TAG, "run-fixture"], "paths": ["/bundle"]}
        for key, value in (("id", "b" * 64), ("hostname", "other"), ("tags", [backup.TAG]), ("paths", ["/wrong"])):
            with self.subTest(key=key), self.assertRaises(RuntimeError):
                backup.verify_snapshot(json.dumps([{**good, key: value}]), SNAPSHOT, "run-fixture", Path("/bundle"))

    def test_overlap_fails_before_repository_access(self):
        with (self.base / "lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with patch.object(backup, "environment", return_value={}), patch.object(backup, "restic") as restic, patch("sys.argv", ["backup", "backup"]):
                with self.assertRaises(BlockingIOError):
                    backup.main()
                restic.assert_not_called()

    def test_wrong_repository_refuses_collection(self):
        with patch.object(backup, "environment", return_value={}), patch.object(backup, "restic", return_value=json.dumps({"id": "0" * 64})), patch.object(backup, "backup") as capture, patch("sys.argv", ["backup", "backup"]):
            with self.assertRaises(RuntimeError):
                backup.main()
            capture.assert_not_called()

    def retention(self, mode, approve=False):
        calls = []
        def restic(env, *args):
            calls.append(args)
            if args[:2] == ("cat", "config"):
                return json.dumps({"id": backup.REPO_ID_PREFIX + "a" * (64 - len(backup.REPO_ID_PREFIX))})
            if args[0] == "snapshots":
                return json.dumps([{"id": SNAPSHOT, "hostname": backup.HOST,
                                    "tags": [backup.TAG, "run-fixture"],
                                    "paths": [str(self.base / "work/bundle.tar")]}])
            return "[]"
        with patch.object(backup, "environment", return_value={}), patch.object(backup, "restic", side_effect=restic), patch("sys.argv", ["backup", mode]):
            if approve:
                (self.base / "last-success.json").write_text(json.dumps({"snapshot_id": SNAPSHOT,
                    "run_tag": "run-fixture", "verified_at": datetime.datetime.now(datetime.timezone.utc).isoformat()}))
                with patch.object(backup, "retention_approved", return_value=SNAPSHOT):
                    backup.main()
            else:
                backup.main()
        return calls

    def test_retention_preview_never_deletes(self):
        calls = self.retention("retention-preview")
        forget = next(c for c in calls if c[0] == "forget")
        self.assertIn("--dry-run", forget)
        self.assertEqual(forget[forget.index("--tag") + 1], backup.TAG + ",verified")
        self.assertEqual(forget[forget.index("--group-by") + 1], "host,paths")
        self.assertEqual(forget[forget.index("--keep-daily") + 1], "7")
        self.assertEqual(forget[forget.index("--keep-weekly") + 1], "4")
        self.assertEqual(forget[forget.index("--keep-monthly") + 1], "3")
        self.assertFalse(any(c[0] == "prune" for c in calls))

    def test_retention_requires_restore_approval(self):
        with self.assertRaises(FileNotFoundError):
            self.retention("retention-apply")

    def test_approved_retention_is_explicit(self):
        calls = self.retention("retention-apply", approve=True)
        self.assertIn(("prune",), calls)
        self.assertNotIn("--dry-run", next(c for c in calls if c[0] == "forget"))

    def test_environment_is_data_not_shell(self):
        env_file, password = self.base / "mortis.env", self.base / "password"
        password.write_text("fake-secret")
        password.chmod(0o600)
        good = f"export RESTIC_REPOSITORY='{backup.REPOSITORY}'\nRESTIC_PASSWORD_FILE={password}\n"
        with patch.object(backup, "ENV_FILE", env_file), patch.object(backup, "PASSWORD", password), patch.object(backup.pwd, "getpwnam", return_value=types.SimpleNamespace(pw_uid=os.geteuid())):
            for content in (good + "EVIL=$(false)\n", good.replace(backup.REPOSITORY, "$(false)"), good + "RESTIC_REPOSITORY=duplicate\n"):
                env_file.write_text(content)
                env_file.chmod(0o600)
                with self.assertRaises(RuntimeError):
                    backup.environment()
            env_file.write_text(good)
            if os.geteuid() != 0:
                self.assertNotIn("RESTIC_PASSWORD", backup.environment())
            env_file.chmod(0o644)
            with self.assertRaises(RuntimeError):
                backup.environment()

    def test_stale_staging_fails_closed(self):
        (self.base / "work").mkdir()
        with self.assertRaises(RuntimeError):
            backup.backup({})

    def test_collector_refuses_arguments_before_docker(self):
        with patch.object(collect.os, "geteuid", return_value=0), patch("sys.argv", ["collect", "/etc/shadow"]), patch.object(collect, "inventory") as inventory:
            with self.assertRaises(RuntimeError):
                collect.main()
            inventory.assert_not_called()

    def test_portrait_symlink_refused(self):
        source = self.base / "source"
        source.mkdir()
        (source / "link").symlink_to("/etc/passwd")
        fd = os.open(source, os.O_RDONLY | os.O_DIRECTORY)
        try:
            with self.assertRaises(OSError):
                collect.copy_tree(fd, self.base / "copied")
        finally:
            os.close(fd)

    def test_nested_portraits_copied_privately_without_changing_source(self):
        source = self.base / "source"
        source.mkdir()
        (source / "nested").mkdir()
        original = source / "nested/image.png"
        original.write_bytes(b"fixture")
        original.chmod(0o600)
        before = original.stat()
        fd = os.open(source, os.O_RDONLY | os.O_DIRECTORY)
        try:
            collect.copy_tree(fd, self.base / "copied")
        finally:
            os.close(fd)
        copied = self.base / "copied/nested/image.png"
        self.assertEqual(copied.read_bytes(), b"fixture")
        self.assertEqual(copied.stat().st_mode & 0o777, 0o600)
        self.assertEqual(original.stat().st_uid, before.st_uid)
        self.assertEqual(original.stat().st_mode, before.st_mode)

    def test_dump_failure_stops_capture(self):
        inventory = {"postgres": {"container_id": "a" * 64}}
        def command(args, **kwargs):
            if "--version" in args:
                return types.SimpleNamespace(stdout=b"pg_dump (PostgreSQL) 17.12")
            kwargs["stdout"].write(b"PGDMPpartial")
            raise subprocess.CalledProcessError(1, "dump")
        with patch.object(collect, "inventory", return_value=inventory), patch.object(collect, "command", side_effect=command), patch.object(collect, "copy_tree") as tree:
            with self.assertRaises(subprocess.CalledProcessError):
                collect.capture(self.base)
            tree.assert_not_called()

    def inventory_fixture(self, change=None):
        services = {}
        for index, service in enumerate(collect.SERVICES, 1):
            identity = str(index) * 64
            services[service] = {"Id": identity, "State": {"Running": True, "Health": {"Status": "healthy"}},
                "Config": {"Image": "fixture@sha256:" + "a" * 64,
                    "Labels": {"com.docker.compose.project": collect.PROJECT, "com.docker.compose.service": service},
                    "Env": ["POSTGRES_DB=mortis_production", "POSTGRES_USER=operator", "POSTGRES_PASSWORD=DO_NOT_RECORD",
                            "DB_HOST=postgres", "DB_PORT=5432", "DB_NAME=mortis_production", "DB_USER=operator"]},
                "Image": "sha256:" + "b" * 64, "HostConfig": {"PortBindings": {}}, "Mounts": []}
        for service, suffix, destination in (("postgres", "postgres_data", "/var/lib/postgresql/data"),
                                              ("backend", "portraits", "/var/lib/mortis/portraits")):
            name = collect.PROJECT + "_" + suffix
            services[service]["Mounts"] = [{"Type": "volume", "Name": name, "Destination": destination,
                                          "Source": "/var/lib/docker/volumes/" + name + "/_data"}]
        if change:
            change(services)
        def command(args, **kwargs):
            service = next(arg.split("=", 2)[2] for arg in args if arg.startswith("label=com.docker.compose.service="))
            return types.SimpleNamespace(stdout=services[service]["Id"].encode())
        def docker_json(args):
            if args[0] == "inspect":
                return [next(s for s in services.values() if s["Id"] == args[1])]
            if args[0] == "image":
                return [{"RepoDigests": [IMAGE]}]
            return [{"Driver": "local", "Options": {}, "Labels": {"com.docker.compose.project": collect.PROJECT},
                     "Mountpoint": "/var/lib/docker/volumes/" + args[2] + "/_data"}]
        with patch.object(collect, "command", side_effect=command), patch.object(collect, "docker_json", side_effect=docker_json):
            return collect.inventory()

    def test_inventory_records_deployed_images_without_credentials(self):
        result = self.inventory_fixture()
        self.assertEqual(result["postgres"]["repository_digests"], [IMAGE])
        self.assertNotIn("DO_NOT_RECORD", json.dumps(result))
        self.assertNotIn("Env", json.dumps(result))

    def test_inventory_refuses_wrong_volume_database_ports_and_unhealthy(self):
        changes = [lambda s: s["postgres"]["Mounts"][0].update(Name="development_volume"),
                   lambda s: s["backend"]["Mounts"][0].update(Source="/wrong"),
                   lambda s: s["postgres"]["State"]["Health"].update(Status="unhealthy"),
                   lambda s: s["postgres"]["HostConfig"].update(PortBindings={"5432/tcp": [{}]}),
                   lambda s: s["backend"]["Config"]["Env"].append("DB_HOST=development"),
                   lambda s: s["backend"]["Config"]["Env"].append("SPRING_DATASOURCE_URL=jdbc:alternate")]
        for change in changes:
            with self.subTest(change=change), self.assertRaises(RuntimeError):
                self.inventory_fixture(change)

    def test_capture_validates_archive_and_records_checksums(self):
        source = self.base / "source"
        source.mkdir()
        (source / "image.png").write_bytes(b"image")
        deployment = self.base / "deploy"
        deployment.mkdir()
        for name in ("compose.yaml", "Caddyfile", ".env"):
            (deployment / name).write_text("private-fixture")
            (deployment / name).chmod(0o600)
        output = self.base / "capture"
        output.mkdir()
        calls = []
        def command(args, **kwargs):
            calls.append(args)
            if "--version" in args:
                return types.SimpleNamespace(stdout=b"pg_dump (PostgreSQL) 17.12")
            if "pg_restore" not in args:
                kwargs["stdout"].write(b"PGDMPfixture")
            return types.SimpleNamespace(returncode=0)
        with patch.object(collect, "PORTRAITS", source), patch.object(collect, "DEPLOY", deployment), patch.object(collect, "command", side_effect=command), patch.object(collect, "inventory", return_value={"postgres": {"container_id": "a" * 64}}):
            collect.capture(output)
        self.assertTrue(any("pg_restore" in args for args in calls))
        self.assertIn("deployment/.env", json.loads((output / "checksums.json").read_text()))
        self.assertNotIn("private-fixture", (output / "metadata.json").read_text())

    def test_restore_drill_checks_data_and_cleans_only_owned_container(self):
        bundle = self.fixture_archive()
        identity = "c" * 64
        calls = []
        def docker(*args, **kwargs):
            calls.append(args)
            return identity.encode() if args[0] == "create" else b""
        def query(container, sql):
            self.assertEqual(container, identity)
            if "string_agg" in sql:
                return [",".join(str(i) for i in range(1, 16))]
            if "NOT success" in sql:
                return ["0"]
            if "SELECT state" in sql:
                return ["COMPLETE"]
            if "storage_key" in sql:
                return ["a" * 36 + "|5"]
            return ["1"]
        with patch.object(restore, "assert_isolated"), patch.object(restore, "inspect_owned") as owned, patch.object(restore, "docker", side_effect=docker), patch.object(restore, "query", side_effect=query):
            restore.drill(bundle, self.base / "restore", IMAGE, socket.gethostname())
        self.assertEqual(calls[-1], ("rm", "--force", "--volumes", identity))
        self.assertEqual(owned.call_count, 2)
        create = calls[0]
        self.assertEqual(create[create.index("--network") + 1], "none")
        self.assertNotIn("--publish", create)
        self.assertNotIn("--volume", create)
        self.assertEqual(json.loads((self.base / "restore/restore-report.json").read_text())["missing_or_wrong_size_portraits"], 0)

    def test_restore_failure_still_checks_ownership_before_cleanup(self):
        bundle = self.fixture_archive()
        identity = "c" * 64
        calls = []
        def docker(*args, **kwargs):
            calls.append(args)
            if "pg_restore" in args:
                raise subprocess.CalledProcessError(1, "pg_restore")
            return identity.encode() if args[0] == "create" else b""
        with patch.object(restore, "assert_isolated"), patch.object(restore, "inspect_owned") as owned, patch.object(restore, "docker", side_effect=docker):
            with self.assertRaises(subprocess.CalledProcessError):
                restore.drill(bundle, self.base / "restore", IMAGE, socket.gethostname())
        self.assertEqual(calls[-1], ("rm", "--force", "--volumes", identity))
        self.assertEqual(owned.call_count, 2)

    def test_restore_extracts_and_checks_all_files(self):
        bundle = self.fixture_archive()
        output = self.base / "restore"
        restore.extract(bundle, output)
        self.assertEqual((output / "deployment/.env").stat().st_mode & 0o777, 0o600)
        with self.assertRaises(FileExistsError):
            restore.extract(bundle, output)

    def test_restore_rejects_tampered_dump(self):
        bundle = self.fixture_archive(lambda files: files.update({"database.dump": b"corrupt"}))
        with self.assertRaises(RuntimeError):
            restore.extract(bundle, self.base / "restore")

    def test_restore_rejects_traversal(self):
        bundle = self.fixture_archive(lambda files: files.update({"../escape": b"unsafe"}))
        with self.assertRaises(RuntimeError):
            restore.extract(bundle, self.base / "restore")
        self.assertFalse((self.base / "escape").exists())

    def test_restore_rejects_links(self):
        bundle = self.base / "bundle.tar"
        with tarfile.open(bundle, "w") as archive:
            link = tarfile.TarInfo("portraits")
            link.type = tarfile.SYMTYPE
            link.linkname = "/tmp"
            archive.addfile(link)
        with self.assertRaises(RuntimeError):
            restore.extract(bundle, self.base / "restore")

    def test_restore_refuses_existing_docker_resources(self):
        for responses in ([b"existing"], [b"", b"existing-volume"]):
            with patch.object(restore, "docker", side_effect=responses), self.assertRaises(RuntimeError):
                restore.assert_isolated()

    def test_restore_refuses_wrong_host_or_production_path(self):
        with patch.object(restore, "assert_isolated") as preflight:
            for host, path in (("not-this-host", self.base / "restore"), (socket.gethostname(), Path("/opt/mortis-ai/deploy/restore"))):
                with self.assertRaises(RuntimeError):
                    restore.drill(Path("unused"), path, IMAGE, host)
            preflight.assert_not_called()

    def test_cleanup_refuses_foreign_container(self):
        item = {"Id": "a" * 64, "Config": {"Labels": {"mortis.restore-run": "other"}}}
        with patch.object(restore, "docker", return_value=json.dumps([item]).encode()), self.assertRaises(RuntimeError):
            restore.inspect_owned("a" * 64, "mine")

    def test_service_timer_and_sudo_are_narrow(self):
        service = (ROOT / "backup/mortis-backup.service").read_text()
        timer = (ROOT / "backup/mortis-backup.timer").read_text()
        sudo = (ROOT / "backup/mortis-backup.sudoers").read_text()
        self.assertIn("User=deploy", service)
        self.assertIn("ExecStart=/usr/local/bin/mortis-backup backup", service)
        self.assertNotIn("retention-apply", service + timer)
        self.assertIn("RandomizedDelaySec=45m", timer)
        self.assertIn('NOPASSWD: /usr/local/sbin/mortis-backup-collect ""', sudo)


if __name__ == "__main__":
    os.umask(0o077)
    unittest.main()
