"""Read-only operations, OS guard refusals and actual death of a disposable signed preflight."""
from contextlib import ExitStack
from io import BytesIO
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from deploy.automation import b1_boundary as b1
from deploy.tests import b1_hold_probe as probe
from deploy.tests import test_execution_approval as a2

ENV = {"PATH": "/usr/bin:/bin", "LANG": "C"}


class GuardTests(unittest.TestCase):
    def test_no_execution_or_caller_controls(self):
        with patch.dict(os.environ, ENV, clear=True), patch.object(b1, "local_target") as identity, \
             patch.object(b1.execution, "record") as record, patch("subprocess.Popen") as process, \
             patch("socket.socket") as socket, patch("os.execve") as execute:
            for args in ([], ["docker", "ps"], ["apply"], ["preflight"], ["recover"], ["publish"], ["revoke"],
                         ["check", "--store=/tmp/store"], ["status", "../ledger"]):
                with self.subTest(args=args), self.assertRaisesRegex(b1.admission.Refusal, "unsupported_operation"):
                    b1.dispatch(args, BytesIO())
            with patch.dict(os.environ, DOCKER_HOST="fixture"), self.assertRaisesRegex(b1.admission.Refusal, "environment"):
                b1.dispatch(["status"], BytesIO())
            for mock in (identity, record, process, socket, execute):
                mock.assert_not_called()

    def test_host_account_and_marker(self):
        account = SimpleNamespace(pw_uid=42, pw_gid=43, pw_shell="/usr/sbin/nologin")
        marker = b"rehearsal-" + b"9"*32 + b"\n"
        with ExitStack() as stack:
            for name, value in (("getuid", 42), ("geteuid", 42), ("getgid", 43), ("getegid", 43), ("getgroups", [43])):
                stack.enter_context(patch.object(os, name, return_value=value))
            uname = stack.enter_context(patch.object(os, "uname", return_value=SimpleNamespace(sysname="Linux", nodename=b1.execution.HOST)))
            stack.enter_context(patch.object(b1.pwd, "getpwnam", side_effect=lambda name: account if name == b1.EXECUTOR else SimpleNamespace(pw_uid=99)))
            physical = stack.enter_context(patch.object(b1.approval, "check_instance"))
            stack.enter_context(patch.object(b1.approval, "check_directory"))
            read = stack.enter_context(patch.object(b1.approval, "read_file", return_value=marker))
            self.assertEqual(b1.local_target(b1.EXECUTOR), marker.decode().strip())
            physical.assert_called_once_with(b1.execution.PHYSICAL)
            with patch.object(os, "geteuid", return_value=0), self.assertRaisesRegex(b1.admission.Refusal, "identity"):
                b1.local_target(b1.EXECUTOR)
            with patch.object(os, "getgroups", return_value=[43, 99]), self.assertRaisesRegex(b1.admission.Refusal, "identity"):
                b1.local_target(b1.EXECUTOR)
            read.return_value = (b1.execution.PHYSICAL + "\n").encode()
            with self.assertRaisesRegex(b1.admission.Refusal, "target"):
                b1.local_target(b1.EXECUTOR)
            uname.return_value.nodename = "other"
            with self.assertRaisesRegex(b1.admission.Refusal, "wrong_host"):
                b1.local_target(b1.EXECUTOR)

    def test_symlink_and_writable_ancestor(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory).resolve()
            leaf = base / "state"
            leaf.mkdir(mode=0o700)
            link = base / "alias"
            link.symlink_to(leaf, target_is_directory=True)
            with self.assertRaisesRegex(b1.admission.Refusal, "unsafe_directory"):
                b1.approval.check_directory(link, os.geteuid(), 0o700)
            base.chmod(0o777)
            with self.assertRaisesRegex(b1.admission.Refusal, "unsafe_directory"):
                b1.approval.check_directory(leaf, os.geteuid(), 0o700)
            marker = leaf / "marker"
            marker.symlink_to(base / "missing")
            with self.assertRaises(OSError):
                b1.approval.read_file(marker, 64, owner=0, mode=0o444)

    def test_requests_are_bounded_before_store_access(self):
        with patch.dict(os.environ, ENV, clear=True), patch.object(b1, "local_target"), \
             patch.object(b1.approval, "check_directory"), patch.object(b1.execution, "record") as record, \
             patch.object(b1.ledger, "_transaction") as transaction:
            for op, size in (("check", 4097), ("status", 34)):
                stream = BytesIO(b"x"*8192)
                with self.assertRaises(b1.admission.Refusal):
                    b1.dispatch([op], stream)
                self.assertEqual(stream.tell(), size)
            record.assert_not_called()
            transaction.assert_not_called()


class SignedCheckTests(a2.ExecutionApprovalFixture):
    def test_check_only_revalidates_expiry_revocation_and_target(self):
        signed = self.collect()
        obj = b1.approval.object_from(signed)["request"]
        raw = b1.approval.encode(obj)
        key, _ = self.fixture_host()
        b1.execution.record("init")
        sig = a2.operator.sign(key, signed, b1.execution.NAMESPACE)
        with patch.dict(os.environ, ENV, clear=True), patch.object(b1, "local_target", return_value=self.marker) as identity:
            def check():
                return b1.dispatch(["check"], BytesIO(raw))
            with self.assertRaisesRegex(b1.admission.Refusal, "unknown_approval"):
                check()
            b1.execution.record("publish", raw=signed, signature=sig)
            self.assertEqual(check()["status"], "matched")
            identity.assert_called_with("m24execapprove")
            with patch.object(b1.execution.time, "time", return_value=obj["expires_at"]), self.assertRaisesRegex(b1.admission.Refusal, "inactive"):
                check()
            b1.execution.record("revoke", rid=obj["request_id"])
            with self.assertRaisesRegex(b1.admission.Refusal, "revoked"):
                check()
            identity.return_value = b1.execution.PHYSICAL
            with self.assertRaisesRegex(b1.admission.Refusal, "wrong_execution_target"):
                check()


class StatusTests(probe.HoldFixture):
    def test_killed_preflight_and_read_only_boundary(self):
        result = self.interrupt_preflight()
        contents = self.db.read_bytes()
        rid = (self.rid + "\n").encode()
        with patch.dict(os.environ, ENV, clear=True), patch.object(b1, "local_target", return_value=self.marker) as identity, \
             patch.object(b1, "DATABASE", self.db), patch.object(b1.approval, "check_directory"), \
             patch.object(b1.execution, "record") as record, patch("subprocess.Popen") as process:
            self.assertEqual(b1.dispatch(["status"], BytesIO(rid)), result)
            identity.assert_called_once_with(b1.EXECUTOR)
            identity.return_value = b1.execution.PHYSICAL
            with self.assertRaisesRegex(b1.admission.Refusal, "wrong_execution_target"):
                b1.dispatch(["status"], BytesIO(rid))
            self.assertEqual(contents, self.db.read_bytes())
            record.assert_not_called()
            process.assert_not_called()
