"""B2 integration with real private SQLite stores and one fresh owner process per exchange."""
from contextlib import closing, contextmanager
import json
import os
from pathlib import Path
import signal
import socket
import sqlite3
import subprocess
import sys
import time
from unittest.mock import patch

from deploy.automation import b2_coordination as b2
from deploy.tests import test_rehearsal_execute as fixtures

KERNEL_PEER_CHECK = b2.authenticate_peer
ROOT = Path(__file__).resolve().parents[2]
BOOT = "import sys; sys.path.insert(0,sys.argv.pop(1)); from deploy.tests.b2_owner_fixture import run; run()"
ENV = {"PATH": "/usr/bin:/bin", "LANG": "C"}


class CoordinationTests(fixtures.IntegratedFixture):
    def setUp(self):
        super().setUp()
        # Socketpairs in this suite are private capabilities passed to a fresh same-UID child.
        # Keep the actual credential function for the denial test; Linux probes use it unpatched.
        peer_check = patch.object(b2, "authenticate_peer", autospec=True)
        self.peer_check = peer_check.start()
        self.addCleanup(peer_check.stop)
        self.root = self.root.resolve()
        self.orderdir = self.root / "ordering"
        self.orderdir.mkdir(mode=0o700)
        path = self.orderdir / "order.lock"
        path.touch(mode=0o444)
        path.chmod(0o444)
        fd = os.open(self.orderdir, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        self.addCleanup(os.close, fd)
        info = path.stat()
        self.order = b2.OrderingLock(fd, (info.st_dev, info.st_ino), os.getuid())
        for directory in ("b2-owner", "b2-worker"):
            (self.root / directory).mkdir(mode=0o700)
        self.store = self.root / "b2-owner/approvals.sqlite"
        self.db = self.root / "b2-worker/ledger.sqlite"
        b2.initialize_store(self.store, self.marker)
        b2.initialize_ledger(self.db, self.marker)
        self.signers = self.root / "config/allowed_signers"
        self.owner = b2.ApprovalOwner(self.store, self.marker, self.signers, lambda: (self.policy, self.observed),
                                     self.order, b2.file_identity(self.store), role_uids=(996, 999))
        self.decisions = {}
        self.fault = "none"
        self.restart_b2()

    @contextmanager
    def connect(self):
        left, right = socket.socketpair()
        with left, right:
            uid = str(os.getuid())
            args = [sys.executable, "-ISB", "-c", BOOT, str(ROOT), str(self.root), self.fault,
                    uid, uid, str(right.fileno()), str(int(time.time())), *map(str, self.owner.store_pin)]
            with subprocess.Popen(args, pass_fds=(right.fileno(),), env=ENV, stdin=subprocess.DEVNULL,
                                  stdout=subprocess.DEVNULL) as child:
                right.close()
                self.helper = child
                try:
                    yield left
                finally:
                    left.close()
                    child.wait(timeout=8)
                    self.assertIn(child.returncode, (0, -signal.SIGKILL))

    def restart_b2(self):
        self.client = b2.FixtureCoordinator(self.db, self.order, self.connect, self.decisions.__getitem__,
                                            self.signers, self.evidence, self.observe, self, lambda plan: None, b2.file_identity(self.db),
                                            role_uids=(999, 996))

    def issue(self, **options):
        def publish(action, *, raw, signature):
            rid = b2.approval.object_from(raw)["request"]["request_id"]
            self.decisions[rid] = raw, signature
            return self.owner.mutate(action, raw=raw, signature=signature)
        with patch.object(fixtures.execution, "record", side_effect=publish):
            return super().issue(**options)

    def audits(self):
        with self.client._transaction(readonly=True) as db:
            return [tuple(row) for row in db.execute("SELECT phase,approval_sequence,confirmed FROM authorizations "
                                                    "WHERE request_id=? ORDER BY rowid", (self.rid,))]

    def test_claim_and_activation_precede_later_revocation(self):
        raw = self.issue()
        def revoke(stage):
            if stage == "after_intent":
                self.owner.mutate("revoke", rid=self.rid)
        self.point = revoke
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertEqual(self.host.started, ["frontend"])
        self.assertEqual(self.audits(), [("prepare", 1, 1), ("claim", 1, 1), ("activation", 1, 1)])
        with closing(sqlite3.connect(self.store)) as db:
            self.assertEqual(db.execute("SELECT seq,action FROM changes ORDER BY seq").fetchall(),
                             [(1, "publish"), (2, "revoke")])

    def test_success_and_duplicate_are_status_only(self):
        raw = self.issue()
        result = self.client.run(raw)
        self.assertEqual(result["state"], "completed")
        self.restart_b2()
        with patch.object(self.client, "connect", side_effect=AssertionError):
            self.assertEqual(self.client.run(raw), result)
        self.assertEqual(self.calls_to_engine, 1)

    def test_revoke_before_claim(self):
        raw = self.issue()
        self.owner.mutate("revoke", rid=self.rid)
        with self.assertRaises(b2.Refusal):
            self.client.run(raw)
        self.assertEqual(self.state(), "approved")
        self.assertEqual(self.calls_to_engine, 0)

    def test_revoke_between_claim_and_activation(self):
        raw = self.issue()
        self.point = lambda stage: self.owner.mutate("revoke", rid=self.rid) if stage == "before_intent" else None
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertNotIn("activation_intent", self.phases())
        self.assertFalse(self.host.started)

    def test_expiry_wrong_policy_changed_decision_and_baseline(self):
        raw = self.issue()
        data, signature = self.decisions[self.rid]
        with patch.object(time, "time", return_value=json.loads(raw)["expires_at"]), self.assertRaises(b2.Refusal):
            self.client.run(raw)
        for changes in ({"contract_digest": "sha256:"+"0"*64}, {"target": fixtures.execution.PHYSICAL}):
            with patch.dict(self.policy, changes), self.assertRaises(b2.Refusal):
                self.client.run(raw)
        self.decisions[self.rid] = data+b" ", signature
        with self.assertRaises(b2.Refusal):
            self.client.run(raw)
        self.decisions[self.rid] = data, signature
        self.host.rows["frontend"]["Id"] = "e"*64
        with self.assertRaises(b2.Refusal):
            self.client.run(raw)
        self.assertEqual(self.calls_to_engine, 0)

    def test_helper_lost_before_ready(self):
        raw = self.issue()
        with patch.object(self.client, "connect", side_effect=OSError), self.assertRaises(b2.Refusal):
            self.client.run(raw)
        self.fault = "after_read"
        with self.assertRaises(b2.Refusal):
            self.client.run(raw)
        self.assertEqual(self.state(), "approved")
        self.owner.mutate("revoke", rid=self.rid)
        self.assertEqual(self.calls_to_engine, 0)

    def interrupted_claim(self, fault):
        peer = self.issue(key="a")
        raw = self.issue()
        self.fault = fault
        with self.assertRaises(b2.Refusal):
            self.client.run(raw)
        self.assertEqual(self.state(), "started")
        self.assertEqual(self.audits()[-1], ("claim", 2, 0))
        self.restart_b2()
        self.assertEqual(self.client.recover(self.rid)["state"], "outcome_uncertain")
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        with self.assertRaisesRegex(b2.Refusal, "cross_store_operator_review_required"):
            self.client.reconcile(self.rid)
        self.fault = "none"
        with self.assertRaisesRegex(b2.Refusal, "target_blocked"):
            self.client.run(peer)
        self.owner.mutate("revoke", rid=self.rid)
        self.assertEqual(self.calls_to_engine, 0)

    def test_helper_killed_waiting_for_commit(self):
        def prove_lock(stage):
            if stage == "signed_read" and self.fault == "while_waiting":
                self.assertEqual(self.helper.wait(timeout=5), -signal.SIGKILL)
                with self.assertRaisesRegex(b2.Refusal, "coordination_busy"):
                    self.owner.mutate("revoke", rid=self.rid)
        self.point = prove_lock
        self.interrupted_claim("while_waiting")

    def test_claim_reply_lost_after_commit(self):
        self.interrupted_claim("lost_ack")

    def test_activation_reply_lost_after_commit(self):
        raw = self.issue()
        original_env = self.env.read_bytes()
        def lose(stage):
            if stage == "before_intent":
                self.fault = "lost_ack"
        self.point = lose
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertEqual(self.audits()[-1], ("activation", 1, 0))
        self.assertEqual(self.env.read_bytes(), original_env)
        self.assertFalse(self.host.started)

    def test_during_claim_writer_cannot_commit_and_peer_cannot_claim(self):
        peer = self.issue(key="a")
        raw = self.issue()
        def race(stage):
            if stage == "signed_read":
                with self.assertRaisesRegex(b2.Refusal, "coordination_busy"):
                    self.owner.mutate("revoke", rid=self.rid)
                with self.assertRaisesRegex(b2.Refusal, "target_busy"):
                    self.client.run(peer)
        self.point = race
        self.assertEqual(self.client.run(raw)["state"], "completed")

    def test_during_revocation_claim_refuses_and_crashed_writer_rolls_back(self):
        raw = self.issue()
        ready_r, ready_w = os.pipe()
        pid = os.fork()
        if pid == 0:
            try:
                os.close(ready_r)
                signal.alarm(8)
                with self.order.hold(writer=True), closing(sqlite3.connect(self.store)) as db:
                    db.execute("INSERT INTO revocations VALUES(?,0,0)", (self.rid,))
                    os.write(ready_w, b"R")
                    signal.pause()
            finally:
                os._exit(1)
        os.close(ready_w)
        try:
            self.assertEqual(os.read(ready_r, 1), b"R")
            with self.assertRaisesRegex(b2.Refusal, "coordination_busy"):
                self.client.run(raw)
        finally:
            os.close(ready_r)
            os.kill(pid, signal.SIGKILL)
            os.waitpid(pid, 0)
        # As owner, recover any hot SQLite journal before a read-only helper opens the DB.
        with closing(sqlite3.connect(self.store)) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM revocations").fetchone(), (0,))
        self.assertEqual(self.client.run(raw)["state"], "completed")

    def test_sqlite_commit_failure_has_no_grant_or_engine(self):
        raw = self.issue()
        self.fail_commit("started")
        with self.assertRaisesRegex(b2.Refusal, "ledger_unavailable"):
            self.client.run(raw)
        self.assertEqual(self.audits(), [("prepare", 1, 1)])
        self.assertEqual(self.calls_to_engine, 0)

    def test_order_inode_cannot_be_substituted(self):
        path = self.orderdir / "order.lock"
        other = self.orderdir / "other"
        path.rename(other)
        path.symlink_to(other)
        with self.assertRaises(OSError), self.order.hold():
            pass
        path.unlink()
        os.link(other, path)
        with self.assertRaisesRegex(b2.Refusal, "unsafe_order_lock"), self.order.hold():
            pass
        path.unlink()
        path.touch(mode=0o444)
        with self.assertRaisesRegex(b2.Refusal, "unsafe_order_lock"), self.order.hold():
            pass
        self.orderdir.chmod(0o777)
        with self.assertRaisesRegex(b2.Refusal, "unsafe_lock_parent"), self.order.hold():
            pass

    def test_cached_ready_or_wrong_postcommit_response_grants_no_work(self):
        raw = self.issue()
        receive = b2.Channel.receive
        seen = []
        def capture(channel):
            obj = receive(channel)
            seen.append(obj)
            return obj
        with patch.object(b2.Channel, "receive", capture):
            self.client.prepare(raw)
        with patch.object(b2.Channel, "receive", return_value=seen[0]), self.assertRaisesRegex(b2.Refusal, "invalid_grant"):
            self.client.run(raw)
        self.assertEqual(self.state(), "approved")
        def replay_ack(channel):
            obj = receive(channel)
            return seen[-1] if "accepted" in obj else obj
        with patch.object(b2.Channel, "receive", replay_ack), self.assertRaisesRegex(b2.Refusal, "invalid_ack"):
            self.client.run(raw)
        self.assertEqual(self.state(), "started")
        self.assertEqual(self.calls_to_engine, 0)

    def test_activation_commit_failure_retains_hold(self):
        raw = self.issue()
        self.fail_commit("activation_intent")
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertEqual(self.audits(), [("prepare", 1, 1), ("claim", 1, 1)])
        self.assertFalse(self.host.started)

    def test_executor_killed_before_activation(self):
        raw = self.issue()
        self.point = lambda stage: os.kill(os.getpid(), signal.SIGKILL) if stage == "before_intent" else None
        pid = os.fork()
        if pid == 0:
            try:
                signal.alarm(12)
                self.client.run(raw)
            finally:
                os._exit(1)
        _, status = os.waitpid(pid, 0)
        self.assertTrue(os.WIFSIGNALED(status) and os.WTERMSIG(status) == signal.SIGKILL)
        self.owner.mutate("revoke", rid=self.rid)
        self.assertEqual(self.client.recover(self.rid)["state"], "outcome_uncertain")
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertNotIn("activation_intent", self.phases())

    def test_store_and_ledger_replacement_and_unsafe_ancestor(self):
        import shutil
        raw = self.issue()
        for path, method in ((self.store, lambda: self.owner.mutate("revoke", rid=self.rid)),
                             (self.db, lambda: self.client.run(raw))):
            old = path.with_suffix(".old")
            path.rename(old)
            shutil.copyfile(old, path)
            path.chmod(0o600)
            with self.assertRaisesRegex(b2.Refusal, "replaced"):
                method()
            old.replace(path)
        ancestor = self.root / "unsafe"
        ancestor.mkdir()
        leaf = ancestor / "worker"
        leaf.mkdir(mode=0o700)
        ancestor.chmod(0o777)
        with self.assertRaisesRegex(b2.Refusal, "unsafe_private_ancestor"):
            b2.private_parent(leaf / "fixture.sqlite")

    def test_protocol_refuses_unbounded_or_unknown_input(self):
        left, right = socket.socketpair()
        with left, right:
            left.sendall((b2.FRAME_LIMIT+1).to_bytes(4, "big"))
            with self.assertRaisesRegex(b2.Refusal, "invalid_frame"):
                self.owner.serve_once(right)
            b2.Channel(left).send({"phase": "revoke", "path": "/tmp/other"})
            with self.assertRaisesRegex(b2.Refusal, "invalid_exchange"):
                self.owner.serve_once(right)

    def test_linux_peer_uid_guard(self):
        from unittest.mock import Mock
        sock = Mock(family=socket.AF_UNIX)
        with patch.object(os, "getuid", return_value=999), patch.object(os, "geteuid", return_value=999), \
             patch.object(socket, "SO_PEERCRED", 17, create=True):
            sock.getsockopt.return_value = b2.struct.pack("3i", 123, 996, 987)
            KERNEL_PEER_CHECK(sock, 999, 996)
            with self.assertRaisesRegex(b2.Refusal, "wrong_peer"):
                KERNEL_PEER_CHECK(sock, 999, 111)
            with self.assertRaisesRegex(b2.Refusal, "wrong_identity"):
                KERNEL_PEER_CHECK(sock, 999, 999)

    def test_executor_dies_while_helper_waits_for_claim(self):
        raw = self.issue()
        self.point = lambda stage: os.kill(os.getpid(), signal.SIGKILL) if stage == "signed_read" else None
        pid = os.fork()
        if pid == 0:
            try:
                signal.alarm(12)
                self.client.run(raw)
            finally:
                os._exit(1)
        _, status = os.waitpid(pid, 0)
        self.assertTrue(os.WIFSIGNALED(status) and os.WTERMSIG(status) == signal.SIGKILL)
        self.assertEqual(self.state(), "approved")
        self.owner.mutate("revoke", rid=self.rid)
        self.assertEqual(self.audits(), [("prepare", 1, 1)])

    def test_owner_independently_rechecks_pinned_policy(self):
        raw = self.issue()
        path = self.root / "config/policy.json"
        path.chmod(0o600)
        path.write_bytes(b2.approval.encode(dict(self.policy, contract_digest="sha256:"+"0"*64)))
        with self.assertRaises(b2.Refusal):
            self.client.run(raw)
        self.assertEqual(self.calls_to_engine, 0)
        self.assertEqual(self.state(), "approved")

    def test_a2_writer_and_a3_reader_cannot_open_b2_stores(self):
        self.issue()
        with patch.object(fixtures.execution, "STORE", self.store.parent), self.assertRaisesRegex(b2.Refusal, "wrong_store"):
            fixtures.execution.record("revoke", rid=self.rid)
        legacy = b2.a3.OfflineCoordinator(self.db, None, None, None, None, None, None)
        with self.assertRaisesRegex(b2.Refusal, "wrong_execution_ledger"):
            legacy.status(self.rid)
        self.assertEqual(self.audits(), [("prepare", 1, 1)])
