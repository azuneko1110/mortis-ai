"""Offline fixtures only: no subprocess may reach Docker, sudo, SSH or Restic."""

import contextlib
import datetime
import fcntl
import hashlib
import importlib.util
import io
import json
import os
import re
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


safety = module("safety", "safety.py")
collect = module("collect", "collect.py")
backup = module("backup", "backup.py")
restore = module("restore", "restore-test.py")
recovery = module("recovery", "verify-checkpoint.py")
POLICY = {"local_repository_id": "f" * 64, "offsite_repository_id": "d" * 64,
          "max_staging_bytes": 64 * 1024**2, "min_free_bytes": 0}
ENVS = {"local": {"FIXTURE_REPO": "local"}, "offsite": {"FIXTURE_REPO": "offsite"},
        "copy": {"FIXTURE_REPO": "copy"}}
REPOSITORY_IDS = {"local": POLICY["local_repository_id"], "offsite": POLICY["offsite_repository_id"]}
SNAPSHOT = "a" * 64
OFFSITE = "c" * 64
R2 = "s3:https://" + "0123456789abcdef" * 2 + ".r2.cloudflarestorage.com/mortis-backups"
CANDIDATE = "e" * 64
IMAGE = "pgvector/pgvector@sha256:" + "b" * 64
CHAT_KEY = "abcdef01-2345-6789-abcd-0123456789ab"
GALLERY_KEY = "22222222-3333-4444-5555-666666666666"


class BackupTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name).resolve()
        self.base.chmod(0o700)
        self.stack = contextlib.ExitStack()
        self.addCleanup(self.stack.close)
        self.old_umask = os.umask(0o077)
        self.addCleanup(os.umask, self.old_umask)
        self.stack.enter_context(patch.object(collect, "SAFETY", safety))
        self.stack.enter_context(patch.object(backup, "SAFETY", safety))
        self.stack.enter_context(patch.object(backup, "POLICY", POLICY))
        self.stack.enter_context(patch.object(backup, "load_safety", return_value=safety))
        self.stack.enter_context(patch.object(safety, "load_policy", return_value=POLICY))
        self.stack.enter_context(patch("subprocess.Popen", side_effect=AssertionError("Real process forbidden")))
        # Default-deny ALL real process execution, including accidentally unmocked calls.
        self.stack.enter_context(patch("subprocess.run", side_effect=AssertionError("Real process forbidden")))
        self.stack.enter_context(patch.object(backup, "STATE", self.base))
        self.stack.enter_context(patch.object(backup, "APPROVAL", self.base / "approval.json"))

    def fixture_archive(self, mutate=None):
        files = {"database.dump": b"PGDMPfixture", "deployment/.env": b"PRIVATE_FIXTURE=not-real\n",
                 "deployment/compose.yaml": b"name: fixture\n", "deployment/Caddyfile": b"fixture\n",
                 "portraits/" + "a" * 36 + ".png": b"image",
                 "portraits/chat-images/" + CHAT_KEY + ".img": b"original",
                 "portraits/chat-images/" + CHAT_KEY + ".thumb": b"thumb",
                 "portraits/gallery/" + GALLERY_KEY + ".img": b"painting",
                 "portraits/gallery/" + GALLERY_KEY + ".thumb": b"small",
                 "metadata.json": json.dumps({"format": 1, "project": "mortis-ai-production",
                                               "started_at": "fixture", "services": {"postgres": {"repository_digests": [IMAGE]}}}).encode()}
        files["checksums.json"] = json.dumps({name: hashlib.sha256(data).hexdigest() for name, data in files.items()}).encode()
        if mutate:
            mutate(files)
        archive = self.base / "bundle.tar"
        with tarfile.open(archive, "w") as target:
            for directory in ("deployment", "portraits", "portraits/chat-images", "portraits/gallery"):
                info = tarfile.TarInfo(directory)
                info.type = tarfile.DIRTYPE
                target.addfile(info)
            for name, data in files.items():
                info = tarfile.TarInfo(name)
                info.size = len(data)
                target.addfile(info, io.BytesIO(data))
        return archive

    def fake_collection(self, args, output, budget, env, **kwargs):
        self.assertEqual(args, ["/usr/bin/sudo", "-n", "--", backup.COLLECTOR])
        budget.write(output, b"fixture-complete-archive")
        return types.SimpleNamespace(returncode=0)

    def fake_restic(self, env, *args):
        repo = env.get("FIXTURE_REPO", "local")
        if args[0] == "copy":
            self.assertEqual(repo, "copy")
            self.copied = args[1]
            return ""
        if repo == "offsite":
            self.assertEqual(args[0], "snapshots")
            self.assertEqual(self.copied, SNAPSHOT)
            return json.dumps([{"id": OFFSITE, "hostname": backup.HOST, "tags": self.tags,
                                "paths": [str(self.base / "work/bundle.tar")]}])
        self.assertEqual(repo, "local")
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
        with patch.object(safety, "stream_process", side_effect=self.fake_collection), patch.object(backup, "restic", side_effect=self.fake_restic):
            backup.backup(ENVS)
        self.assertFalse((self.base / "work").exists())
        record = json.loads((self.base / "last-success.json").read_text())
        self.assertEqual(record["snapshot_id"], SNAPSHOT)
        self.assertEqual(record["offsite_snapshot_id"], OFFSITE)
        self.assertEqual(self.copied, SNAPSHOT)
        self.assertEqual((self.base / "last-success.json").stat().st_mode & 0o777, 0o600)

    def test_checkpoint_promotion_is_separate_from_daily_retention(self):
        def collect_checkpoint(args, *streams, **options):
            self.assertEqual(args[-1], "--checkpoint")
            return self.fake_collection(args[:-1], *streams, **options)
        def checkpoint_restic(env, *args):
            if args[0] == "tag":
                self.assertEqual(args, ("tag", "--add", "checkpoint-verified", "--remove", "candidate", CANDIDATE))
                self.tags.remove("candidate")
                self.tags.append("checkpoint-verified")
                return ""
            return self.fake_restic(env, *args)
        with patch.object(safety, "stream_process", side_effect=collect_checkpoint), \
             patch.object(backup, "restic", side_effect=checkpoint_restic), contextlib.redirect_stdout(io.StringIO()) as log:
            backup.backup(ENVS, checkpoint=True)
        self.assertEqual(json.loads(log.getvalue().splitlines()[-1]),
                         {"event": "checkpoint_complete", "snapshot_id": SNAPSHOT, "offsite_snapshot_id": OFFSITE})
        self.assertIn("migration-checkpoint", self.tags)
        self.assertNotIn("verified", self.tags)
        self.assertFalse((self.base / "last-success.json").exists())
        self.assertEqual(json.loads((self.base / "last-checkpoint.json").read_text())["snapshot_id"], SNAPSHOT)

    def test_remote_checkpoint_receipt_requires_matching_snapshot_and_completed_source_drill(self):
        folder = self.base / "V23"
        folder.mkdir()
        (folder / "restore-test.py").touch()
        repo_id = self.base / "repository-id"
        repo_id.write_text("f" * 64)
        self.stack.enter_context(patch.object(recovery, "REPOSITORY_ID", repo_id))
        self.stack.enter_context(patch.object(recovery, "DRILLS", self.base))
        self.stack.enter_context(patch.object(recovery.os, "geteuid", return_value=1000))
        self.stack.enter_context(patch.object(Path, "home", return_value=self.base))
        loader = self.stack.enter_context(patch.object(recovery.importlib.util, "module_from_spec"))
        self.stack.enter_context(patch.object(recovery.importlib.util, "spec_from_file_location"))
        drill = loader.return_value
        drill.assert_isolated = lambda: None
        drill.SCHEMA_VERSION = 23
        def restored(bundle, output, image, host):
            self.assertTrue(bundle.is_file())
            self.assertEqual(image, IMAGE)
            output.mkdir()
            (output / "restore-report.json").write_text(json.dumps({"flyway": "V1-V23", "missing_or_wrong_size_portraits": 0}))
        drill.drill.side_effect = restored
        def stopped(files):
            meta = json.loads(files["metadata.json"])
            files["metadata.json"] = json.dumps(dict(meta, consistency="stopped-writer checkpoint")).encode()
        bundle = self.fixture_archive(stopped)
        row = {"id": SNAPSHOT, "hostname": backup.HOST, "tags": [backup.TAG, "migration-checkpoint", "checkpoint-verified"],
               "paths": ["/var/lib/mortis-backup/work/bundle.tar"]}
        for expected_id in (CANDIDATE, SNAPSHOT):
            data = json.dumps({"schema": 23, "snapshot": expected_id}).encode()
            with patch("sys.stdin", types.SimpleNamespace(buffer=io.BytesIO(data))), \
                 patch("subprocess.check_output", side_effect=[json.dumps({"id": "f"*64}), json.dumps([row])]), \
                 patch("subprocess.run", side_effect=lambda args, **kw: kw["stdout"].write(bundle.read_bytes())), \
                 contextlib.redirect_stdout(io.StringIO()) as log:
                if expected_id == CANDIDATE:
                    with self.assertRaises(ValueError):
                        recovery.main()
                    drill.drill.assert_not_called()
                else:
                    recovery.main()
                    drill.drill.assert_called_once()
                    self.assertEqual(log.getvalue().strip(), "Verified checkpoint " + SNAPSHOT)

    def test_collection_failure_never_invokes_restic(self):
        with patch.object(safety, "stream_process", side_effect=subprocess.CalledProcessError(1, "collector")), patch.object(backup, "restic") as restic:
            with self.assertRaises(subprocess.CalledProcessError):
                backup.backup(ENVS)
            restic.assert_not_called()
        self.assertFalse((self.base / "work").exists())
        self.assertFalse((self.base / "last-success.json").exists())

    def test_restic_partial_exit_is_failure_and_preserves_old_success(self):
        previous = self.base / "last-success.json"
        previous.write_text("previous-success")
        with patch.object(safety, "stream_process", side_effect=self.fake_collection), patch.object(backup, "restic", side_effect=subprocess.CalledProcessError(3, "restic")):
            with self.assertRaises(subprocess.CalledProcessError):
                backup.backup(ENVS)
        self.assertEqual(previous.read_text(), "previous-success")
        self.assertFalse((self.base / "work").exists())

    def test_missing_remote_snapshot_cannot_record_success(self):
        def restic(env, *args):
            return json.dumps({"message_type": "summary", "snapshot_id": SNAPSHOT}) if args[0] == "backup" else "[]"
        with patch.object(safety, "stream_process", side_effect=self.fake_collection), patch.object(backup, "restic", side_effect=restic):
            with self.assertRaises(RuntimeError):
                backup.backup(ENVS)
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
            with patch.object(backup, "environment", return_value=ENVS), patch.object(backup, "restic") as restic, patch("sys.argv", ["backup", "backup"]):
                with self.assertRaises(BlockingIOError):
                    backup.main()
                restic.assert_not_called()

    def test_wrong_repository_refuses_collection(self):
        with patch.object(backup, "environment", return_value=ENVS), patch.object(backup, "restic", return_value=json.dumps({"id": "0" * 64})), patch.object(backup, "backup") as capture, patch("sys.argv", ["backup", "backup"]):
            with self.assertRaises(RuntimeError):
                backup.main()
            capture.assert_not_called()

    def retention(self, mode, approve=False, forget_output="[]"):
        calls = []
        def restic(env, *args):
            repo = env["FIXTURE_REPO"]
            calls.append((repo, *args))
            if args[:2] == ("cat", "config"):
                return json.dumps({"id": REPOSITORY_IDS[repo]})
            if args[0] == "snapshots":
                return json.dumps([{"id": args[2], "hostname": backup.HOST,
                                    "tags": [backup.TAG, "run-fixture"],
                                    "paths": [str(self.base / "work/bundle.tar")]}])
            return forget_output
        with patch.object(backup, "environment", return_value=ENVS), patch.object(backup, "restic", side_effect=restic), patch("sys.argv", ["backup", mode]):
            if approve:
                (self.base / "last-success.json").write_text(json.dumps({"snapshot_id": SNAPSHOT,
                    "offsite_snapshot_id": OFFSITE, "run_tag": "run-fixture", "verified_at": datetime.datetime.now(datetime.timezone.utc).isoformat()}))
                with patch.object(backup, "retention_approved", return_value=SNAPSHOT):
                    backup.main()
            else:
                backup.main()
        return calls

    def test_retention_preview_never_deletes(self):
        calls = self.retention("retention-preview")
        forgets = [c for c in calls if c[1] == "forget"]
        self.assertEqual([c[0] for c in forgets], ["local", "offsite"])
        for forget in forgets:
            self.assertIn("--dry-run", forget)
            self.assertNotIn("--prune", forget)
            self.assertEqual(forget[forget.index("--tag") + 1], backup.TAG + ",verified")
            self.assertEqual(forget[forget.index("--group-by") + 1], "host,paths")
            self.assertEqual(forget[forget.index("--keep-daily") + 1], "7")
            self.assertEqual(forget[forget.index("--keep-weekly") + 1], "4")
            self.assertEqual(forget[forget.index("--keep-monthly") + 1], "6")
        self.assertFalse(any(c[1] == "prune" for c in calls))

    def test_retention_requires_restore_approval(self):
        with self.assertRaises(FileNotFoundError):
            self.retention("retention-apply")

    def test_approved_retention_is_explicit(self):
        calls = self.retention("retention-apply", approve=True)
        forgets = [c for c in calls if c[1] == "forget"]
        self.assertEqual([c[0] for c in forgets], ["local", "offsite"])
        for forget in forgets:
            self.assertIn("--prune", forget)
            self.assertNotIn("--dry-run", forget)
        # Each repository's latest success is confirmed before anything is deleted.
        self.assertIn(("local", "snapshots", "--json", SNAPSHOT), calls)
        self.assertIn(("offsite", "snapshots", "--json", OFFSITE), calls)

    def test_retention_accepts_the_prune_report_after_the_removed_snapshots(self):
        groups = json.dumps([{"keep": [{}], "remove": [{}, {}]}, {"keep": [{}], "remove": None}])
        for report in ("", "\nloading indexes...\ndone\n", '\n{"message_type":"summary"}\n'):
            with self.subTest(report=report), contextlib.redirect_stdout(io.StringIO()) as out:
                calls = self.retention("retention-apply", approve=True, forget_output=groups + report)
                self.assertEqual([c[0] for c in calls if c[1] == "forget"], ["local", "offsite"])
                self.assertIn("removed: 4.", out.getvalue())

    def test_retention_rejects_output_without_snapshot_groups(self):
        for output in ("", "Fatal: unavailable", '{"message_type":"summary"}'):
            with self.subTest(output=output), self.assertRaises((ValueError, RuntimeError)):
                self.retention("retention-apply", approve=True, forget_output=output)

    def test_daily_backup_prunes_only_after_restore_approval(self):
        for approved in (False, True):
            with self.subTest(approved=approved), patch.object(backup, "environment", return_value=ENVS), \
                 patch.object(backup, "restic", return_value=json.dumps({"id": "unused"})) as restic, \
                 patch.object(backup, "backup") as capture, patch.object(backup, "apply_retention", return_value=0) as prune, \
                 patch("sys.argv", ["backup", "backup"]), contextlib.redirect_stdout(io.StringIO()):
                restic.side_effect = lambda env, *args: json.dumps({"id": REPOSITORY_IDS[env["FIXTURE_REPO"]]})
                if approved:
                    (self.base / "approval.json").write_text("{}")
                backup.main()
                capture.assert_called_once()
                self.assertEqual(prune.called, approved)

    def test_daily_job_pings_success_or_fail_without_logging_the_url(self):
        url = "https://hc-ping.com/01234567-89ab-cdef-0123-456789abcdef"
        for failure, expected in ((None, url), (RuntimeError("PRIVATE"), url + "/fail")):
            sent = []
            def urlopen(request, timeout):
                sent.append((request.full_url, request.get_method(), timeout))
                return contextlib.nullcontext()
            with self.subTest(failure=failure), patch.object(backup, "PING_URL", url), \
                 patch.object(backup, "main", side_effect=failure), patch("sys.argv", ["backup", "backup"]), \
                 patch.object(backup.urllib.request, "urlopen", side_effect=urlopen), \
                 contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(io.StringIO()) as err:
                if failure:
                    with self.assertRaises(SystemExit):
                        backup.entrypoint()
                else:
                    backup.entrypoint()
            self.assertEqual(sent, [(expected, "POST", 10)])
            self.assertNotIn("hc-ping", out.getvalue() + err.getvalue())
            self.assertNotIn("PRIVATE", out.getvalue() + err.getvalue())

    def test_ping_failure_never_fails_the_job_and_manual_commands_never_ping(self):
        url = "https://hc-ping.com/01234567-89ab-cdef-0123-456789abcdef"
        with patch.object(backup, "PING_URL", url), patch.object(backup, "main"), patch("sys.argv", ["backup", "backup"]), \
             patch.object(backup.urllib.request, "urlopen", side_effect=OSError("down")), \
             contextlib.redirect_stdout(io.StringIO()) as out:
            backup.entrypoint()
        self.assertIn("ping_failed", out.getvalue())
        with patch.object(backup, "PING_URL", url), patch.object(backup, "main"), patch("sys.argv", ["backup", "check"]), \
             patch.object(backup.urllib.request, "urlopen") as urlopen:
            backup.entrypoint()
        urlopen.assert_not_called()

    def test_offsite_copy_failure_keeps_previous_success(self):
        previous = self.base / "last-success.json"
        previous.write_text("previous-success")
        def restic(env, *args):
            if args[0] == "copy":
                raise subprocess.CalledProcessError(1, "restic")
            return self.fake_restic(env, *args)
        with patch.object(safety, "stream_process", side_effect=self.fake_collection), \
             patch.object(backup, "restic", side_effect=restic), contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaises(subprocess.CalledProcessError):
                backup.backup(ENVS)
        self.assertEqual(previous.read_text(), "previous-success")
        self.assertFalse((self.base / "work").exists())

    def test_missing_offsite_snapshot_cannot_record_success(self):
        def restic(env, *args):
            if env["FIXTURE_REPO"] == "offsite":
                return "[]"
            return self.fake_restic(env, *args)
        with patch.object(safety, "stream_process", side_effect=self.fake_collection), \
             patch.object(backup, "restic", side_effect=restic), contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaises(RuntimeError):
                backup.backup(ENVS)
        self.assertFalse((self.base / "last-success.json").exists())

    def test_environment_is_data_not_shell(self):
        env_file, password, local = self.base / "offsite.env", self.base / "password", self.base / "local-repo"
        password.write_text("fake-secret")
        password.chmod(0o600)
        local.mkdir(mode=0o700)
        ping = "https://hc-ping.com/01234567-89ab-cdef-0123-456789abcdef"
        good = (f"export RESTIC_REPOSITORY='{R2}'\nAWS_ACCESS_KEY_ID=" + "a1" * 16 +
                "\nAWS_SECRET_ACCESS_KEY=" + "b2" * 32 + "\n")
        with patch.object(backup, "OFFSITE_ENV", env_file), patch.object(backup, "PASSWORD", password), \
             patch.object(backup, "LOCAL_REPOSITORY", local), \
             patch.object(backup.pwd, "getpwnam", return_value=types.SimpleNamespace(pw_uid=os.geteuid())):
            for content in (good + "EVIL=$(false)\n", good.replace(R2, "$(false)"), good + "RESTIC_REPOSITORY=duplicate\n",
                            good.replace(R2, "s3:https://s3.amazonaws.com/other-bucket"),
                            good.replace(R2, "sftp:elsewhere:/repo"), good + "MORTIS_HEALTHCHECK_URL=https://evil.example/ping\n",
                            good + "RESTIC_PASSWORD=inline\n", "\n".join(good.splitlines()[:2]) + "\n"):
                env_file.write_text(content)
                env_file.chmod(0o600)
                with self.subTest(content=content), self.assertRaises(RuntimeError):
                    backup.environment()
            env_file.write_text(good + f"MORTIS_HEALTHCHECK_URL={ping}\n")
            if os.geteuid() != 0:
                envs = backup.environment()
                self.assertEqual(set(envs), {"local", "offsite", "copy"})
                self.assertEqual(envs["local"]["RESTIC_REPOSITORY"], str(local))
                self.assertNotIn("AWS_SECRET_ACCESS_KEY", envs["local"])
                self.assertEqual(envs["offsite"]["RESTIC_REPOSITORY"], R2)
                self.assertEqual(envs["copy"]["RESTIC_FROM_REPOSITORY"], str(local))
                self.assertNotIn("MORTIS_HEALTHCHECK_URL", envs["offsite"])
                self.assertTrue(all("RESTIC_PASSWORD" not in env for env in envs.values()))
                self.assertEqual(backup.PING_URL, ping)
            local.chmod(0o755)
            with self.assertRaises(RuntimeError):
                backup.environment()
            local.chmod(0o700)
            env_file.chmod(0o644)
            with self.assertRaises(RuntimeError):
                backup.environment()

    def test_stale_staging_fails_closed(self):
        (self.base / "work").mkdir()
        with self.assertRaises(RuntimeError):
            backup.backup(ENVS)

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
                collect.copy_tree(fd, self.base / "copied", safety.Budget(self.base, 8 * 1024**2, 0))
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
            collect.copy_tree(fd, self.base / "copied", safety.Budget(self.base, 8 * 1024**2, 0))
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
        with patch.object(collect, "inventory", return_value=inventory), patch.object(collect, "command", side_effect=command), patch.object(collect, "copy_tree") as tree, patch.object(safety, "stream_process", side_effect=subprocess.CalledProcessError(1, "dump")):
            with self.assertRaises(subprocess.CalledProcessError):
                collect.capture(self.base, safety.Budget(self.base, 8 * 1024**2, 0))
            tree.assert_not_called()

    def inventory_fixture(self, change=None, checkpoint=False):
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
            return collect.inventory(checkpoint)

    def test_checkpoint_requires_stopped_writers_and_tracks_restart_times(self):
        def stopped(rows):
            for service, row in rows.items():
                running = service in ("postgres", "caddy")
                row["State"].update(Running=running, Status="running" if running else "exited",
                                    StartedAt="start", FinishedAt="finish")
        self.assertEqual(self.inventory_fixture(stopped, checkpoint=True)["backend"]["finished_at"], "finish")
        with self.assertRaises(RuntimeError):
            self.inventory_fixture(stopped)
        def restarted(rows):
            stopped(rows)
            rows["backend"]["State"].update(Running=True, Status="running")
        with self.assertRaises(RuntimeError):
            self.inventory_fixture(restarted, checkpoint=True)

    def test_inventory_records_deployed_images_without_credentials(self):
        result = self.inventory_fixture()
        self.assertEqual(result["postgres"]["repository_digests"], [IMAGE])
        self.assertNotIn("DO_NOT_RECORD", json.dumps(result))
        self.assertNotIn("Env", json.dumps(result))

    def test_inventory_refuses_wrong_volume_database_ports_and_unhealthy(self):
        changes = [lambda s: s["postgres"]["Mounts"][0].update(Name="development_volume"),
                   lambda s: s["backend"]["Mounts"][0].update(Source="/wrong"),
                   lambda s: s["backend"]["Config"]["Env"].append("CHAT_IMAGE_STORAGE_DIR=/tmp/chat-images"),
                   lambda s: s["backend"]["Config"]["Env"].append("GALLERY_STORAGE_DIR=/tmp/gallery"),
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
        (source / "chat-images").mkdir()
        (source / "chat-images" / (CHAT_KEY + ".img")).write_bytes(b"original")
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
            if "pg_restore" in args:
                # What a child process reads: the OS file offset, not Python's buffer.
                stdin_seen.append(os.read(kwargs["stdin"].fileno(), 1 << 20))
            else:
                kwargs["stdout"].write(b"PGDMPfixture")
            return types.SimpleNamespace(returncode=0)
        stdin_seen = []
        with patch.object(collect, "PORTRAITS", source), patch.object(collect, "DEPLOY", deployment), patch.object(collect, "command", side_effect=command), patch.object(collect, "inventory", return_value={"postgres": {"container_id": "a" * 64}}), patch.object(safety, "stream_process", side_effect=lambda args, output, *rest: output.write(b"PGDMPfixture")):
            collect.capture(output, safety.Budget(self.base, 8 * 1024**2, 0))
        self.assertTrue(any("pg_restore" in args for args in calls))
        self.assertEqual(stdin_seen, [b"PGDMPfixture"])
        checksums = json.loads((output / "checksums.json").read_text())
        self.assertIn("deployment/.env", checksums)
        self.assertEqual(checksums[f"portraits/chat-images/{CHAT_KEY}.img"], hashlib.sha256(b"original").hexdigest())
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
                return [",".join(str(i) for i in range(1, restore.SCHEMA_VERSION + 1))]
            if "information_schema.tables" in sql and "'character_event_scenes'" in sql:
                return ["0"]
            if "information_schema.tables" in sql:
                self.assertIn("'character_romance_events'", sql)
                self.assertIn("'message_images'", sql)
                self.assertIn("'chat_image_cleanup'", sql)
                self.assertIn("'gallery_images'", sql)
                return [str(len(restore.REQUIRED_TABLES))]
            if "information_schema.columns" in sql:
                for column in ("romance_enabled", "romance_disposition", "affection", "romance_status",
                               "romance_style"):
                    self.assertIn(f"('character_relationships','{column}')", sql)
                self.assertIn("('character_turn_progression','affection_change')", sql)
                for column in ("outcome", "request_id"):
                    self.assertIn(f"('character_romance_events','{column}')", sql)
                return [str(len(restore.REQUIRED_COLUMNS))]
            if "messages_content_trgm_idx" in sql:
                self.assertIn("gin_trgm_ops", sql)
                return [str(len(restore.REQUIRED_INDEXES))]
            if "NOT success" in sql:
                return ["0"]
            if "SELECT state" in sql:
                return ["COMPLETE"]
            if sql == restore.CHAT_IMAGE_QUERY:
                return [f"{CHAT_KEY}|8|5"]
            if sql == restore.GALLERY_QUERY:
                return [f"{GALLERY_KEY}|8|5"]
            if "storage_key" in sql:
                return ["a" * 36 + "|5"]
            return ["1"]
        with patch.object(restore, "wait_database"), patch.object(restore, "assert_isolated"), patch.object(restore, "inspect_owned") as owned, patch.object(restore, "docker", side_effect=docker), patch.object(restore, "query", side_effect=query):
            restore.drill(bundle, self.base / "restore", IMAGE, socket.gethostname())
        self.assertEqual(calls[-1], ("rm", "--force", "--volumes", identity))
        self.assertEqual(owned.call_count, 2)
        create = calls[0]
        self.assertEqual(create[create.index("--network") + 1], "none")
        self.assertNotIn("--publish", create)
        self.assertNotIn("--volume", create)
        report = json.loads((self.base / "restore/restore-report.json").read_text())
        self.assertEqual(report["missing_or_wrong_size_portraits"], 0)
        self.assertEqual(report["missing_or_wrong_size_chat_image_files"], 0)
        self.assertEqual(report["missing_or_wrong_size_gallery_files"], 0)

    def test_missing_gallery_files_are_reported(self):
        media = self.base / "media"
        (media / "gallery").mkdir(parents=True)
        (media / "gallery" / (GALLERY_KEY + ".img")).write_bytes(b"painting")
        row = f"{GALLERY_KEY}|8|5"
        self.assertEqual(restore.check_chat_image_files([row], media, "gallery"), 1)
        (media / "gallery" / (GALLERY_KEY + ".thumb")).write_bytes(b"small")
        self.assertEqual(restore.check_chat_image_files([row], media, "gallery"), 0)

    def test_manual_and_extracted_chat_media_checks_agree(self):
        media = self.base / "media"
        folder = media / "chat-images"
        folder.mkdir(parents=True)
        (folder / (CHAT_KEY + ".img")).write_bytes(b"original")
        archive = self.base / "portraits.tar"
        with tarfile.open(archive, "w") as tar:
            tar.add(media, arcname=".")
        for row, missing in [(f"{CHAT_KEY}|8|", 0), (f"{CHAT_KEY}|4|", 1), (f"{CHAT_KEY}|8|5", 1)]:
            with self.subTest(row=row):
                self.assertEqual(restore.check_chat_image_files([row], media), missing)
                if missing:
                    with self.assertRaises(RuntimeError):
                        restore.verify_chat_image_tar([row], archive)
                else:
                    self.assertEqual(restore.verify_chat_image_tar([row], archive), 1)
        self.assertEqual(restore.verify_chat_image_tar([], archive), 0)

    def test_missing_navigation_indexes_fail_the_drill(self):
        with patch.object(restore, "query", return_value=["4"]), self.assertRaises(RuntimeError):
            restore.verify_navigation_indexes("fixture")

    def test_restore_drill_expects_the_latest_backend_migration(self):
        migrations = ROOT.parent / "backend/src/main/resources/db"
        versions = sorted(int(re.match(r"V(\d+)__", path.name).group(1)) for path in migrations.glob("*/V*__*.sql"))
        self.assertEqual(versions, list(range(1, restore.SCHEMA_VERSION + 1)),
                         "A new migration needs restore-test.py SCHEMA_VERSION and its schema checks updated")

    def test_restore_drill_rejects_an_older_schema(self):
        bundle = self.fixture_archive()
        identity = "c" * 64
        calls = []
        def docker(*args, **kwargs):
            calls.append(args)
            return identity.encode() if args[0] == "create" else b""
        def query(container, sql):
            self.assertIn("string_agg", sql)
            return [",".join(str(i) for i in range(1, restore.SCHEMA_VERSION))]
        with patch.object(restore, "wait_database"), patch.object(restore, "assert_isolated"), patch.object(restore, "inspect_owned"), patch.object(restore, "docker", side_effect=docker), patch.object(restore, "query", side_effect=query):
            with self.assertRaises(RuntimeError):
                restore.drill(bundle, self.base / "restore", IMAGE, socket.gethostname())
        self.assertEqual(calls[-1], ("rm", "--force", "--volumes", identity))

    def test_restore_failure_still_checks_ownership_before_cleanup(self):
        bundle = self.fixture_archive()
        identity = "c" * 64
        calls = []
        def docker(*args, **kwargs):
            calls.append(args)
            if "pg_restore" in args:
                raise subprocess.CalledProcessError(1, "pg_restore")
            return identity.encode() if args[0] == "create" else b""
        with patch.object(restore, "wait_database"), patch.object(restore, "assert_isolated"), patch.object(restore, "inspect_owned") as owned, patch.object(restore, "docker", side_effect=docker):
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

    def test_mac_drill_only_checks_its_own_label_on_a_shared_daemon(self):
        calls = []
        def docker(*args, **kwargs):
            calls.append(args)
            return b""
        with patch.object(restore, "SHARED_DAEMON", True), patch.object(restore, "docker", side_effect=docker):
            restore.assert_isolated()
        self.assertEqual(calls, [("ps", "--all", "--quiet", "--filter", "label=mortis.restore-run")])
        stderr = io.StringIO()
        with patch.object(restore, "SHARED_DAEMON", True), patch.object(restore, "docker", return_value=b"279e2bc3cc5c\n"):
            with contextlib.redirect_stderr(stderr), self.assertRaises(RuntimeError):
                restore.assert_isolated()
        self.assertIn("Leftover restore drill container(s): 279e2bc3cc5c.", stderr.getvalue())
        with patch.object(restore.sys, "platform", "linux"), self.assertRaises(RuntimeError):
            restore.use_mac_docker_desktop()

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

    def test_low_space_refused_before_any_write(self):
        with patch.object(safety.shutil, "disk_usage", return_value=types.SimpleNamespace(free=100)):
            with self.assertRaises(safety.Failure) as error:
                safety.Budget(self.base, 1000, 200)
        self.assertEqual(error.exception.code, "disk_reserve")

    def test_reserve_checked_during_writes(self):
        free = types.SimpleNamespace(free=10 * 1024**2)
        output = io.BytesIO()
        with patch.object(safety.shutil, "disk_usage", return_value=free):
            budget = safety.Budget(self.base, 100, 0)
            budget.write(output, b"first")
            free.free = 1
            with self.assertRaises(safety.Failure):
                budget.write(output, b"must-not-write")
        self.assertEqual(output.getvalue(), b"first")

    def test_archive_and_dump_byte_limit(self):
        output = io.BytesIO()
        budget = safety.Budget(self.base, 5, 0)
        writer = safety.Writer(output, budget)
        writer.write(b"12345")
        with self.assertRaises(safety.Failure) as error:
            writer.write(b"6")
        self.assertEqual(error.exception.code, "staging_limit")
        self.assertEqual(output.getvalue(), b"12345")

    def test_oversized_portrait_refused_before_copy(self):
        source = self.base / "photos"
        source.mkdir()
        (source / "large.png").write_bytes(b"123456")
        fd = os.open(source, os.O_RDONLY | os.O_DIRECTORY)
        try:
            with self.assertRaises(safety.Failure):
                collect.copy_tree(fd, self.base / "copied", safety.Budget(self.base, 5, 0))
        finally:
            os.close(fd)
        self.assertFalse((self.base / "copied/large.png").exists())

    def test_partial_collection_limit_failure_cleans_plaintext(self):
        def oversized(args, output, budget, env, **kwargs):
            budget.write(output, b"partial")
            raise safety.Failure("staging_limit")
        with patch.object(safety, "stream_process", side_effect=oversized), patch.object(backup, "restic") as restic:
            with self.assertRaises(safety.Failure):
                backup.backup(ENVS)
            restic.assert_not_called()
        self.assertFalse((self.base / "work").exists())
        self.assertFalse((self.base / "last-success.json").exists())

    def test_cleanup_failure_cannot_advance_success(self):
        marker = self.base / "last-success.json"
        marker.write_text("previous")
        output = io.StringIO()
        with patch.object(safety, "stream_process", side_effect=self.fake_collection), patch.object(backup, "restic", side_effect=self.fake_restic), patch.object(backup.shutil, "rmtree", side_effect=OSError("PRIVATE_ERROR")), contextlib.redirect_stdout(output):
            with self.assertRaises(OSError):
                backup.backup(ENVS)
        self.assertEqual(marker.read_text(), "previous")
        self.assertIn('"snapshot_uploaded"', output.getvalue())
        self.assertNotIn('"backup_complete"', output.getvalue())
        self.assertEqual(safety.STAGE, "cleanup")

    def test_collector_stage_failures_never_upload_or_advance_success(self):
        marker = self.base / "last-success.json"
        marker.write_text("previous")
        for stage in ("inventory", "dump", "portraits", "archive", "cleanup"):
            with self.subTest(stage=stage):
                output = io.StringIO()
                def failed_collection(args, target, budget, env, **kwargs):
                    budget.write(target, b"partial archive")
                    raise safety.Failure("process_failed", 1, stage)
                with patch.object(safety, "stream_process", side_effect=failed_collection), patch.object(backup, "restic") as restic, contextlib.redirect_stdout(output):
                    with self.assertRaises(safety.Failure) as raised:
                        backup.backup(ENVS)
                self.assertEqual(raised.exception.stage, stage)
                restic.assert_not_called()
                self.assertEqual(marker.read_text(), "previous")
                self.assertFalse((self.base / "last-success.pending").exists())
                self.assertFalse((self.base / "work").exists())
                self.assertNotIn("backup_complete", output.getvalue())

    def test_interruption_after_upload_does_not_record_success(self):
        real_remove = backup.shutil.rmtree
        def interrupted(path):
            real_remove(path)
            backup.interrupted()
        with patch.object(safety, "stream_process", side_effect=self.fake_collection), patch.object(backup, "restic", side_effect=self.fake_restic), patch.object(backup.shutil, "rmtree", side_effect=interrupted):
            with self.assertRaises(safety.Failure):
                backup.backup(ENVS)
        self.assertFalse((self.base / "last-success.json").exists())

    def test_policy_requires_full_independent_id(self):
        for identity in ("99aee5b309", "REPLACE_ME", "", "g" * 64, "d" * 64):
            with self.assertRaises(safety.Failure):
                safety.validate_policy({"local_repository_id": "d" * 64, "offsite_repository_id": identity})
        with self.assertRaises(safety.Failure):
            safety.validate_policy({"expected_repository_id": "f" * 64})
        valid = safety.validate_policy({"local_repository_id": "f" * 64, "offsite_repository_id": "d" * 64})
        self.assertEqual(valid["min_free_bytes"], 10 * 1024**3)
        self.assertEqual(valid["max_staging_bytes"], 4 * 1024**3)

    def test_same_prefix_wrong_repository_rejected(self):
        wrong = POLICY["local_repository_id"][:10] + "a" * 54
        with patch.object(backup, "environment", return_value=ENVS), patch.object(backup, "restic", return_value=json.dumps({"id": wrong})), patch.object(backup, "backup") as capture, patch("sys.argv", ["backup", "backup"]):
            with self.assertRaises(RuntimeError):
                backup.main()
            capture.assert_not_called()

    def test_diagnostics_never_include_exception_text_or_arguments(self):
        safety.stage("upload")
        error = subprocess.CalledProcessError(3, ["tool", "PRIVATE_ARGUMENT"], stderr=b"PRIVATE_CONTENT")
        text = safety.diagnostic(error, "backup")
        self.assertNotIn("PRIVATE", text)
        self.assertEqual(json.loads(text)["subprocess_exit"], 3)
        self.assertEqual(json.loads(text)["stage"], "upload")

    def test_readiness_requires_tcp_and_successful_database_query(self):
        calls, attempts = [], [0]
        def docker(*args, **kwargs):
            calls.append(args)
            if args[0] == "inspect":
                return json.dumps([{"State": {"Running": True}}]).encode()
            if "pg_isready" in args:
                self.assertIn("127.0.0.1", args)
                attempts[0] += 1
                if attempts[0] == 1:
                    raise subprocess.CalledProcessError(2, "pg_isready")
                return b"ready"
            self.assertIn("psql", args)
            return b"mortis_restore\n"
        with patch.object(restore, "docker", side_effect=docker), patch.object(restore.time, "sleep"):
            restore.wait_database("a" * 64)
        self.assertEqual(attempts[0], 2)
        self.assertIn("psql", calls[-1])

    def test_readiness_stopped_container_and_timeout_fail(self):
        with patch.object(restore, "docker", return_value=b'[{"State":{"Running":false}}]'):
            with self.assertRaises(RuntimeError):
                restore.wait_database("fixture")
        with self.assertRaises(TimeoutError):
            restore.wait_database("fixture", seconds=0)

    def test_readiness_rejects_failed_query_and_wrong_database(self):
        results = iter([subprocess.CalledProcessError(1, "psql"), b"wrong_database\n", b"mortis_restore\n"])
        queries = []
        def docker(*args, **kwargs):
            if args[0] == "inspect":
                return b'[{"State":{"Running":true}}]'
            if "pg_isready" in args:
                return b"ready"
            queries.append(args)
            result = next(results)
            if isinstance(result, Exception):
                raise result
            return result
        with patch.object(restore, "docker", side_effect=docker), patch.object(restore.time, "sleep"):
            restore.wait_database("fixture")
        self.assertEqual(len(queries), 3)

    def test_trusted_module_rejects_writable_ancestor(self):
        path = Path("/usr/local/lib/mortis-backup/safety.py")
        def info(node):
            return types.SimpleNamespace(st_uid=0, st_mode=0o40777 if node == path.parent else 0o100644)
        with patch.object(Path, "lstat", info):
            with self.assertRaises(safety.Failure):
                safety.trusted_path(path)

    def test_root_extraction_is_refused(self):
        with patch.object(restore.os, "geteuid", return_value=0):
            with self.assertRaises(RuntimeError):
                restore.extract(Path("unused"), self.base / "root-output")
        self.assertFalse((self.base / "root-output").exists())

    def test_extraction_rejects_symlink_parent(self):
        bundle = self.fixture_archive()
        parent = self.base / "link"
        parent.symlink_to(self.base, target_is_directory=True)
        with self.assertRaises(OSError):
            restore.extract(bundle, parent / "redirected")
        self.assertFalse((self.base / "redirected").exists())

    def test_stream_limit_terminates_child(self):
        process = unittest.mock.MagicMock()
        process.__enter__.return_value = process
        process.poll.return_value = None
        selector = unittest.mock.MagicMock()
        selector.__enter__.return_value = selector
        selector.select.return_value = [object()]
        budget = safety.Budget(self.base, 2, 0)
        with patch.object(safety.subprocess, "Popen", return_value=process), patch.object(safety.selectors, "DefaultSelector", return_value=selector), patch.object(safety.os, "read", return_value=b"too-large"):
            with self.assertRaises(safety.Failure):
                safety.stream_process(["fixture"], io.BytesIO(), budget, {})
        process.terminate.assert_called_once()

    def test_integration_missing_approval_never_discovers_docker(self):
        spec = importlib.util.spec_from_file_location("integration", ROOT / "tests/backup-integration.py")
        integration = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(integration)
        with patch.object(integration, "APPROVAL", self.base / "missing-approval"), patch.object(integration.os, "geteuid", return_value=0), patch.object(integration, "docker") as docker:
            with self.assertRaises(FileNotFoundError):
                integration.host_preflight(socket.gethostname())
            docker.assert_not_called()

    def test_extraction_parent_rename_does_not_redirect_writes(self):
        bundle = self.fixture_archive()
        output = self.base / "extracted"
        replacement = self.base / "attacker"
        replacement.mkdir(mode=0o700)
        original = restore.relative_parent
        moved = [False]
        def swap(root, parts):
            if not moved[0]:
                moved[0] = True
                output.rename(self.base / "original-root")
                output.symlink_to(replacement, target_is_directory=True)
            return original(root, parts)
        with patch.object(restore, "relative_parent", side_effect=swap):
            with self.assertRaises(RuntimeError):
                restore.extract(bundle, output)
        self.assertEqual(list(replacement.iterdir()), [])
        self.assertTrue((self.base / "original-root/database.dump").exists())


if __name__ == "__main__":
    os.umask(0o077)
    unittest.main()
