"""Offline harness regressions: no Docker, systemd, database or repository calls."""

import importlib.util
import json
import os
from pathlib import Path
import signal
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("backup_integration", Path(__file__).with_name("backup-integration.py"))
harness = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(harness)
PROJECT = "mortis-backup-it-" + "a" * 12
REAL_RUN = subprocess.run


class HarnessTests(unittest.TestCase):
    def setUp(self):
        self.block_run = patch("subprocess.run", side_effect=AssertionError("Real process forbidden"))
        self.block_run.start()
        self.addCleanup(self.block_run.stop)
        self.block_popen = patch("subprocess.Popen", side_effect=AssertionError("Real process forbidden"))
        self.block_popen.start()
        self.addCleanup(self.block_popen.stop)
        self.unit = harness.TestUnit(PROJECT)
        self.unit.attempted = self.unit.accepted = True

    def state(self, **changes):
        return {"Id": self.unit.name, "LoadState": "loaded", "Transient": "yes",
                "Description": self.unit.description, "ActiveState": "active", "SubState": "exited",
                "Result": "success", "ExecMainCode": "1", "ExecMainStatus": "0",
                "MainPID": "0", "ControlPID": "0", "ControlGroup": "/system.slice/" + self.unit.name,
                "MemoryPeak": "123456", **changes}

    def test_restrictive_umask_keeps_code_traversable_and_payload_private(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            previous = os.umask(0o077)
            try:
                code = harness.prepare_code(base)
                private = base / "private"
                private.mkdir(mode=0o700)
                (private / "password").write_text("fixture")
            finally:
                os.umask(previous)
            self.assertEqual(stat.S_IMODE(code.stat().st_mode), 0o755)
            self.assertEqual(code.stat().st_uid, os.geteuid())
            for name in harness.MODULES:
                self.assertEqual(stat.S_IMODE((code / name).stat().st_mode), 0o644)
            self.assertEqual(stat.S_IMODE(private.stat().st_mode), 0o700)
            self.assertEqual(stat.S_IMODE((private / "password").stat().st_mode), 0o600)

    def test_start_has_no_wait_and_tracks_exact_unit_before_submission(self):
        self.unit.attempted = self.unit.accepted = False
        def start(args, **kwargs):
            self.assertTrue(self.unit.attempted)
            self.assertIn(self.unit.name, args)
            self.assertIn("--no-block", args)
            self.assertNotIn("--wait", args)
            self.assertIn("KillMode=control-group", args)
            self.assertIn("TimeoutStartSec=1800", args)
        with patch.object(self.unit, "state", return_value={"LoadState": "not-found"}), patch.object(harness, "run", side_effect=start):
            self.unit.start(Path("/fixture/runner"))
        self.assertTrue(self.unit.accepted)

    def test_existing_unit_never_started_or_stopped(self):
        self.unit.attempted = self.unit.accepted = False
        with patch.object(self.unit, "state", return_value=self.state()), patch.object(harness, "run") as run:
            with self.assertRaises(RuntimeError):
                self.unit.start(Path("/fixture/runner"))
            self.unit.stop()
            run.assert_not_called()

    def test_start_timeout_still_tracks_unit_for_cleanup(self):
        self.unit.attempted = self.unit.accepted = False
        with patch.object(self.unit, "state", return_value={"LoadState": "not-found"}), patch.object(harness, "run", side_effect=subprocess.TimeoutExpired("systemd-run", 30)):
            with self.assertRaises(subprocess.TimeoutExpired):
                self.unit.start(Path("/fixture/runner"))
        self.assertTrue(self.unit.attempted)
        self.assertFalse(self.unit.accepted)
        with patch.object(self.unit, "state", side_effect=[self.state(ActiveState="activating"), self.state(ActiveState="inactive")]), patch.object(self.unit, "empty_cgroup", return_value=True), patch.object(harness, "run") as run:
            self.unit.stop()
        self.assertIn(self.unit.name, run.call_args.args[0])

    def test_success_while_unit_remains_active_captures_exit_and_peak(self):
        states = [self.state(ActiveState="activating", SubState="start"), self.state()]
        with patch.object(self.unit, "state", side_effect=states), patch.object(self.unit, "empty_cgroup", return_value=True), patch.object(harness.time, "sleep"):
            result = self.unit.wait()
        self.assertEqual(result, {"memory_peak_bytes": 123456, "memory_peak_supported": True,
                                 "service_result": "success", "exec_main_code": 1, "exec_main_status": 0})

    def test_memory_peak_unsupported_is_explicit(self):
        for peak in ("", "[not set]", "infinity", str(2**64 - 1)):
            with self.subTest(peak=peak), patch.object(self.unit, "state", return_value=self.state(MemoryPeak=peak)), patch.object(self.unit, "empty_cgroup", return_value=True):
                result = self.unit.wait()
                self.assertIsNone(result["memory_peak_bytes"])
                self.assertFalse(result["memory_peak_supported"])

    def test_failed_exit_signal_inactive_and_excess_memory_are_failures(self):
        cases = [{"ActiveState": "failed", "Result": "exit-code"}, {"ExecMainStatus": "1"},
                 {"ExecMainCode": "2"}, {"Result": "timeout"}, {"ActiveState": "inactive"},
                 {"MainPID": "42"}, {"MemoryPeak": str(513 * 1024**2)}]
        for change in cases:
            with self.subTest(change=change), patch.object(self.unit, "state", return_value=self.state(**change)), patch.object(self.unit, "empty_cgroup", return_value=True):
                with self.assertRaises(RuntimeError):
                    self.unit.wait()

    def test_completion_timeout_is_bounded(self):
        with patch.object(self.unit, "state", return_value=self.state(ActiveState="activating")), patch.object(harness.time, "monotonic", side_effect=[0, 0, 1, 2]), patch.object(harness.time, "sleep"):
            with self.assertRaises(TimeoutError):
                self.unit.wait(seconds=1)

    def test_stop_waits_for_pids_and_all_descendants(self):
        states = [self.state(), self.state(ActiveState="deactivating", MainPID="42"),
                  self.state(ActiveState="inactive"), self.state(ActiveState="inactive")]
        with patch.object(self.unit, "state", side_effect=states), patch.object(self.unit, "empty_cgroup", side_effect=[False, True]), patch.object(harness, "run") as run, patch.object(harness.time, "sleep"):
            self.unit.stop()
        run.assert_called_once_with(["/usr/bin/systemctl", "stop", "--no-block", self.unit.name], timeout=10)

    def test_cgroup_population_includes_descendants(self):
        with tempfile.TemporaryDirectory() as directory:
            self.unit.cgroup = Path(directory)
            events = self.unit.cgroup / "cgroup.events"
            events.write_text("populated 1\nfrozen 0\n")
            self.assertFalse(self.unit.empty_cgroup())
            events.write_text("populated 0\nfrozen 0\n")
            self.assertTrue(self.unit.empty_cgroup())

    def test_missing_cgroup_events_is_not_proof_of_termination(self):
        with tempfile.TemporaryDirectory() as directory:
            self.unit.cgroup = Path(directory)
            with self.assertRaises(RuntimeError):
                self.unit.empty_cgroup()
            self.unit.cgroup = Path(directory) / "removed"
            self.assertTrue(self.unit.empty_cgroup())

    def test_foreign_unit_never_stopped(self):
        with patch.object(self.unit, "state", return_value=self.state(Description="unrelated")), patch.object(harness, "run") as run:
            with self.assertRaises(RuntimeError):
                self.unit.stop()
            run.assert_not_called()

    def test_missing_acknowledged_unit_checks_leftover_cgroup(self):
        with patch.object(self.unit, "state", return_value={"LoadState": "not-found"}), patch.object(self.unit, "empty_cgroup", return_value=False):
            with self.assertRaises(RuntimeError):
                self.unit.stop()

    def test_systemctl_missing_unit_exit_is_distinguished_from_bus_error(self):
        with patch.object(harness, "run", side_effect=subprocess.CalledProcessError(1, "systemctl", output=b"LoadState=not-found\n")):
            self.assertEqual(self.unit.state(), {"LoadState": "not-found"})
        with patch.object(harness, "run", side_effect=subprocess.CalledProcessError(1, "systemctl", output=b"")):
            with self.assertRaises(subprocess.CalledProcessError):
                self.unit.state()

    def test_start_timeout_and_missing_unit_preserve_fixtures(self):
        self.unit.accepted = False
        with patch.object(self.unit, "state", return_value={"LoadState": "not-found"}), patch.object(harness, "cleanup") as cleanup, patch.object(harness.shutil, "rmtree") as remove:
            with self.assertRaises(RuntimeError):
                harness.finish(self.unit, PROJECT, Path("/fixture"))
            cleanup.assert_not_called()
            remove.assert_not_called()

    def test_stop_timeout_prevents_all_destructive_cleanup(self):
        with patch.object(self.unit, "state", return_value=self.state()), patch.object(harness, "run"), patch.object(harness.time, "monotonic", side_effect=[0, 91]), patch.object(harness, "cleanup") as cleanup, patch.object(harness.shutil, "rmtree") as remove:
            with self.assertRaises(TimeoutError):
                harness.finish(self.unit, PROJECT, Path("/fixture"))
            cleanup.assert_not_called()
            remove.assert_not_called()

    def test_exception_timeout_and_interruption_cleanup_order(self):
        for error in (RuntimeError("service failed"), TimeoutError(), InterruptedError(), KeyboardInterrupt()):
            with self.subTest(error=type(error).__name__), tempfile.TemporaryDirectory() as directory:
                base = Path(directory) / "owned"
                base.mkdir()
                events = []
                def stop():
                    self.assertEqual(signal.getsignal(signal.SIGTERM), signal.SIG_IGN)
                    events.append("stop")
                previous = signal.getsignal(signal.SIGTERM)
                with patch.object(harness.tempfile, "mkdtemp", return_value=str(base)), patch.object(harness, "TestUnit", return_value=self.unit), patch.object(harness, "exercise", side_effect=error), patch.object(self.unit, "stop", side_effect=stop), patch.object(harness, "cleanup", side_effect=lambda _: events.append("docker")), patch.object(harness.shutil, "rmtree", side_effect=lambda _: events.append("files")):
                    with self.assertRaises(type(error)):
                        harness.run_fixture(PROJECT, "fixture")
                self.assertEqual(events, ["stop", "docker", "files"])
                self.assertEqual(signal.getsignal(signal.SIGTERM), previous)

    def test_incomplete_cleanup_has_no_temporary_directory_finalizer(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory) / "owned"
            base.mkdir()
            with patch.object(harness.tempfile, "mkdtemp", return_value=str(base)), patch.object(harness, "TestUnit", return_value=self.unit), patch.object(harness, "exercise", side_effect=TimeoutError()), patch.object(self.unit, "stop", side_effect=TimeoutError()), patch.object(harness, "cleanup") as cleanup:
                with self.assertRaises(TimeoutError):
                    harness.run_fixture(PROJECT, "fixture")
            self.assertTrue(base.is_dir())
            cleanup.assert_not_called()

    def test_success_result_only_after_ordered_cleanup(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory) / "owned"
            base.mkdir()
            events = []
            with patch.object(harness.tempfile, "mkdtemp", return_value=str(base)), patch.object(harness, "TestUnit", return_value=self.unit), patch.object(harness, "exercise", return_value={"fixture_backup_restore": "passed"}), patch.object(self.unit, "stop", side_effect=lambda: events.append("stop")), patch.object(harness, "cleanup", side_effect=lambda _: events.append("docker")):
                result = harness.run_fixture(PROJECT, "fixture")
            self.assertEqual(events, ["stop", "docker"])
            self.assertFalse(base.exists())
            self.assertEqual(result["owned_docker_cleanup"], "passed")

    def test_signal_handler_aborts_into_cleanup(self):
        with self.assertRaises(InterruptedError):
            harness.interrupted(signal.SIGTERM, None)

    def test_cleanup_rejects_foreign_docker_container(self):
        responses = [b"a" * 64, json.dumps([{"Id": "a" * 64, "Config": {"Labels": {"mortis.integration": "foreign"}}}]).encode()]
        with patch.object(harness, "docker", side_effect=responses) as docker:
            with self.assertRaises(RuntimeError):
                harness.cleanup(PROJECT)
        self.assertFalse(any(call.args[0] == "rm" for call in docker.call_args_list))

    def test_cleanup_covers_owned_restore_and_compose_containers(self):
        compose_id, restore_id = "a" * 64, "b" * 64
        responses = [compose_id.encode(), json.dumps([{"Id": compose_id, "Config": {"Labels": {"com.docker.compose.project": PROJECT}}}]).encode(), b"",
                     restore_id.encode(), json.dumps([{"Id": restore_id, "Config": {"Labels": {"mortis.integration": PROJECT}}}]).encode(), b"", b"", b""]
        with patch.object(harness, "docker", side_effect=responses) as docker:
            harness.cleanup(PROJECT)
        removals = [call.args for call in docker.call_args_list if call.args[0] == "rm"]
        self.assertEqual(removals, [("rm", "--force", "--volumes", compose_id), ("rm", "--force", "--volumes", restore_id)])


@unittest.skipUnless(sys.platform == "linux" and os.geteuid() == 0, "requires root in disposable Linux container")
class LinuxPermissionTests(unittest.TestCase):
    def test_actual_unprivileged_import_and_write_denial_under_0077(self):
        import pwd
        nobody = pwd.getpwnam("nobody")
        previous = os.umask(0o077)
        try:
            with tempfile.TemporaryDirectory(prefix="mortis-code-permissions-", dir="/var/lib") as directory:
                base = Path(directory)
                base.chmod(0o711)
                code = harness.prepare_code(base)
                def drop_privileges():
                    os.setgroups([])
                    os.setgid(nobody.pw_gid)
                    os.setuid(nobody.pw_uid)
                result = REAL_RUN([sys.executable, "-I", "-B", "-c", harness.CODE_PROBE, str(code)],
                                  preexec_fn=drop_privileges, check=True, stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE, env={"PATH": "/usr/bin:/bin"}, timeout=15)
                self.assertEqual(result.stdout, b"fixture-code-access-ok\n")
                self.assertEqual(code.stat().st_uid, 0)
                self.assertEqual(stat.S_IMODE(code.stat().st_mode), 0o755)
        finally:
            os.umask(previous)


if __name__ == "__main__":
    unittest.main()
