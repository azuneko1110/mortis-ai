"""Local process rehearsal. Socketpairs model the two roles; the Linux probe authenticates actual UIDs."""
from contextlib import redirect_stdout
import json
import os
from pathlib import Path
import signal
import socket
import tempfile
import time
import traceback
import unittest
from unittest.mock import patch

from deploy.tests import b2_hold_probe as hold
from deploy.tests import b2_linux_probe as probe
from deploy.tests.test_rehearsal_execute import IntegratedFixture, operator

b2 = probe.b2


class HoldTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        public = self.root / hold.CASE
        public.mkdir()
        probe.export_case(public, IntegratedFixture, operator)
        read = lambda name: (public / name).read_bytes()
        raw_a, raw_b = read("decision"), read("decision-b")
        self.a, self.b = hold.requests(raw_a, raw_b)
        self.decisions = {self.a["request_id"]: (raw_a, read("signature")),
                          self.b["request_id"]: (raw_b, read("signature-b"))}
        self.policy = b2.approval.object_from(read("policy"))
        self.obs, self.manifest, self.pin = read("observation"), read("manifest"), public / "allowed_signers"
        self.db = self.root / "worker" / "ledger.sqlite"
        self.store = self.root / "owner" / "approvals.sqlite"
        for path in (self.db, self.store):
            path.parent.mkdir(mode=0o700)
        b2.initialize_store(self.store, self.a["target"])
        b2.initialize_ledger(self.db, self.a["target"])
        lock = self.root / "order.lock"
        lock.touch()
        lock.chmod(0o444)
        fd = os.open(self.root, os.O_DIRECTORY)
        self.addCleanup(os.close, fd)
        self.order = b2.OrderingLock(fd, (lock.stat().st_dev, lock.stat().st_ino), os.getuid())

    def child(self, action, run):
        pid = os.fork()
        if pid:
            return pid
        code = 1
        try:
            signal.alarm(18)
            with (self.root / action).open("x") as log, redirect_stdout(log), patch.object(b2, "authenticate_peer"), \
                    patch.object(time, "time", return_value=operator.NOW):
                try:
                    run()
                    code = 0
                except BaseException:
                    traceback.print_exc(file=log)
        finally:
            os._exit(code)

    def check_exit(self, pid, action, expected=0):
        _, status = os.waitpid(pid, 0)
        self.assertEqual(os.waitstatus_to_exitcode(status), expected, (self.root / action).read_text())

    def owner(self):
        return b2.ApprovalOwner(self.store, self.a["target"], self.pin, lambda: (self.policy, self.obs),
                                self.order, b2.file_identity(self.store), role_uids=(996, 999))

    def worker(self, action, connect):
        evidence, observe, engine = probe.fixture_driver(self.db, None, "kill-claim", self.policy, self.obs, self.manifest)
        worker = b2.FixtureCoordinator(self.db, self.order, connect, self.decisions.__getitem__, self.pin,
                                       evidence, observe, engine, lambda _: None, b2.file_identity(self.db),
                                       role_uids=(999, 996))
        hold.worker_step(action, worker, self.a, self.b)

    def pair(self, stage, expected):
        owner, worker = "owner-" + stage, "worker-" + stage
        channels = {label: socket.socketpair() for label in hold.endpoints(worker)}
        def serve():
            for _, right in channels.values():
                right.close()
            def accept(label):
                if stage == "a" and label == "prepare-a":
                    (self.root / "published").touch(exist_ok=False)
                return channels[label][0]
            hold.owner_step(owner, self.owner(), self.decisions, accept)
        owner_pid = self.child(owner, serve)
        for left, _ in channels.values():
            left.close()
        def run():
            if stage == "a":
                probe.wait_for(lambda: (self.root / "published").exists())
            streams = iter(right for _, right in channels.values())
            self.worker(worker, lambda: next(streams))
        worker_pid = self.child(worker, run)
        for _, right in channels.values():
            right.close()
        try:
            self.check_exit(worker_pid, worker, expected)
        finally:
            self.check_exit(owner_pid, owner)

    def test_different_authorized_request_after_confirmed_claim_sigkill(self):
        self.pair("a", -signal.SIGKILL)
        self.check_exit(self.child("recover-a", lambda: self.worker("recover-a", None)), "recover-a")
        before = [path.read_bytes() for path in (self.db, self.store)]
        self.pair("b", 0)
        self.check_exit(self.child("audit", lambda: self.worker("audit", None)), "audit")
        self.check_exit(self.child("owner-audit", lambda: hold.owner_step(
            "owner-audit", self.owner(), self.decisions, None)), "owner-audit")
        self.assertEqual(before, [path.read_bytes() for path in (self.db, self.store)])
        read = lambda name: json.loads((self.root / name).read_text())
        self.assertEqual(read("recover-a"), read("audit"))
        final = read("audit")["executions"]
        self.assertEqual([dict(item, state="approved") for item in final], read("worker-a"))
        self.assertEqual(read("worker-b"), {"request_id": self.b["request_id"], "refusal": "target_blocked",
                                            "engine_calls": 0})

    def test_busy_target_and_unavailable_helper_do_not_satisfy_the_hold_check(self):
        self.pair("a", -signal.SIGKILL)
        self.check_exit(self.child("recover-a", lambda: self.worker("recover-a", None)), "recover-a")
        def unavailable():
            raise b2.Refusal("helper_unavailable")
        with patch.object(time, "time", return_value=operator.NOW):
            with b2.ledger._host_lock(self.db), self.assertRaisesRegex(b2.Refusal, "^target_busy$"):
                self.worker("worker-b", unavailable)
            with self.assertRaisesRegex(b2.Refusal, "^helper_unavailable$"):
                self.worker("worker-b", unavailable)

    def test_replay_is_not_a_second_request(self):
        raw, _ = self.decisions[self.a["request_id"]]
        with self.assertRaisesRegex(b2.Refusal, "^incompatible_fixture_pair$"):
            hold.requests(raw, raw)
