"""A3 integration. The only connection to plan_release is here, against a temporary DockerFixture."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, redirect_stdout, redirect_stderr
from copy import deepcopy
from dataclasses import replace
import io
import json
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
from unittest.mock import patch

from deploy.automation import rehearsal_execute as coordinator
from deploy.automation import execution_simulation as ledger
from deploy.automation import execution_approval as execution
from deploy.automation import operator_approval as approval
from deploy.tests import test_execution_approval as a2
from deploy.tests import test_operator_approval as operator
from deploy.tests import test_release as engine_fixture
from deploy.tests.test_execution_simulation import SimulatedExit

engine = engine_fixture.release
SERVICES = ledger.SERVICES


class IntegratedFixture(a2.ExecutionApprovalFixture):
    def setUp(self):
        super().setUp()
        self.base = (self.root / "engine").resolve()
        self.base.mkdir()
        self.old, self.new = {}, {}
        for i, service in enumerate(SERVICES, 1):
            ref = f"ghcr.io/azuneko1110/mortis-ai-{service}@sha256:" + str(i)*64
            self.old[service] = {"ref": ref, "commit": "4"*40}
            self.new[service] = {"ref": self.manifest["images"][service.upper()], "commit": self.manifest["commit"]}
            self.policy["baseline"][service] = ref
            self.obs["apps"][service].update(configured=ref, running=ref)
        self.observed = approval.encode(self.obs)
        self.policy["observation_digest"] = execution.digest(self.observed)
        self.observation = deepcopy(self.obs)
        self.env = self.base / ".env"
        self.env.write_text("DB_PASSWORD=fixture\n" + "".join(f"{s.upper()}_IMAGE={self.old[s]['ref']}\n" for s in SERVICES))
        self.env.chmod(0o600)
        for name in ("compose.yaml", "Caddyfile"):
            shutil.copyfile(engine_fixture.DEPLOY / name, self.base / name)
        with patch.object(engine_fixture, "OLD", self.old), patch.object(engine_fixture, "NEW", self.new):
            self.host = engine_fixture.DockerFixture(self.base)
        for service in SERVICES:
            self.host.rows[service]["Id"] = self.obs["apps"][service]["container_id"]
        self.key, self.store = self.fixture_host()
        execution.record("init")
        self.db = self.root / "ledger.sqlite"
        coordinator.initialize(self.db, self.marker)
        self.calls_to_engine = 0
        self.point = lambda name: None
        self.restart()
        deny = patch.object(engine, "execute", side_effect=AssertionError("external command attempted"))
        self.external = deny.start()
        self.addCleanup(deny.stop)
        self.addCleanup(self.external.assert_not_called)

    def restart(self):
        self.client = coordinator.OfflineCoordinator(self.db, self.store, execution.CONFIG / "allowed_signers",
                                                    self.evidence, self.observe, self, lambda plan: None)

    def evidence(self, rid):
        self.point("signed_read")
        obs = deepcopy(self.observation)
        obs["observed_at"] = int(time.time())
        for service in SERVICES:
            row = self.host.rows[service]
            ref = row["Config"]["Image"]
            obs["apps"][service].update(configured=self.host.model()["services"][service]["image"], running=ref,
                                        revision=self.host.images[ref]["Config"]["Labels"]["org.opencontainers.image.revision"],
                                        image_id=row["Image"], container_id=row["Id"])
        return coordinator.Evidence(self.marker, self.policy, self.observed, approval.encode(obs),
                                    operator.fixtures.encode(self.manifest))

    def observe(self, jid):
        model = self.host.model()
        path = self.base / ".releases" / (jid + ".json")
        rows = self.host.rows
        try:
            self.host.snapshot(model)
            self.host.https()
            healthy = True
        except engine.Refused:
            healthy = False
        return ledger.Observation(tuple(model["services"][s]["image"] for s in SERVICES),
                                  tuple(rows[s]["Config"]["Image"] for s in SERVICES),
                                  tuple(rows[s]["Id"] for s in (*SERVICES, "caddy", "postgres")), healthy,
                                  not self.host.residual_verifier, json.loads(path.read_bytes()) if path.exists() else None)

    def simulate(self, plan, checkpoints, manifest):
        self.calls_to_engine += 1
        self.point("engine_entry")
        self.assertEqual(self.client.status(plan.request_id)["state"], "started")
        only = engine.APPS if plan.scope == "full" else [plan.scope]
        def verified():
            self.point("before_intent")
            checkpoints.verified()
            self.point("after_intent")
        path = self.base / "release.json"
        path.write_bytes(manifest)
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            engine._plan_release(self.host, self.base, engine.manifest(path), only, plan.mode == "apply", None, False,
                                checkpoints=replace(checkpoints, verified=verified))

    def issue(self, scope="frontend", mode="apply", key="f", request_id=None):
        self.record.update(scope=scope, mode=mode)
        self.proof_archive()
        with patch.object(operator.collector.secrets, "token_hex", return_value=request_id or key*32):
            raw = execution.collect(self.gh, self.registry_client, self.policy, self.marker, self.observed, "73",
                                    "2", operator.fixtures.SHA, "81", "2", scope, mode, "600")
        signature = operator.sign(self.key, raw, execution.NAMESPACE)
        execution.record("publish", raw=raw, signature=signature)
        request = approval.encode(json.loads(raw)["request"])
        result = self.client.prepare(request)
        self.rid = result["request_id"]
        self.journal = self.base / ".releases" / (result["journal_id"] + ".json")
        return request

    def revoke(self):
        return execution.record("revoke", rid=self.rid)

    def state(self):
        return self.client.status(self.rid)["state"]

    def phases(self):
        with ledger._transaction(self.db, readonly=True) as db:
            return [r[0] for r in db.execute("SELECT state FROM execution_events WHERE request_id=? ORDER BY sequence",
                                             (self.rid,))]

    def crash(self, name):
        def at(point):
            if point == name:
                raise SimulatedExit()
        self.point = at

    def fail_commit(self, state):
        # Deferred FK violation happens at COMMIT, after all UPDATE and event INSERT statements succeed.
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("CREATE TABLE faults(id TEXT REFERENCES executions(request_id) DEFERRABLE INITIALLY DEFERRED)")
            db.execute(f"""CREATE TRIGGER fault AFTER INSERT ON execution_events WHEN NEW.state='{state}'
                           BEGIN INSERT INTO faults VALUES('absent'); END""")


class IntegrationTests(IntegratedFixture):
    def test_success_signed_decision_engine_and_ledger_correlate(self):
        raw = self.issue(scope="full")
        result = self.client.run(raw)
        self.assertEqual(result["state"], "completed")
        record = json.loads(self.journal.read_bytes())
        matched = execution.record("check", raw=raw)
        self.assertEqual(record["execution"]["decision_sha256"], matched["decision_sha256"])
        self.assertEqual(record["execution"]["fingerprint"], result["fingerprint"])
        self.assertEqual(record["release"], self.new)
        self.assertEqual(record["previous"], self.old)
        with ledger._transaction(self.db, readonly=True) as db:
            rows = db.execute("SELECT e.reason, o.snapshot FROM execution_events e JOIN observations o "
                              "ON e.evidence_digest=o.digest WHERE e.request_id=?", (self.rid,)).fetchall()
            snapshots = {reason: json.loads(snapshot) for reason, snapshot in rows}
            self.assertEqual(snapshots["engine_verified"]["journal"]["status"], "applying")
            self.assertEqual(snapshots["observations_checked"]["journal"]["status"], "healthy")
        self.assertEqual(self.host.started, ["backend", "frontend"])
        self.assertEqual(set(self.host.verified), {self.old["backend"]["ref"], self.new["backend"]["ref"]})
        self.assertFalse(self.host.pulled)
        self.revoke()
        self.restart()
        with patch.object(self.client, "evidence_for", side_effect=AssertionError):
            self.assertEqual(self.client.status(self.rid), result)
            self.assertEqual(self.client.run(raw), result)
        self.assertEqual(self.calls_to_engine, 1)

    def test_backend_preflight(self):
        raw = self.issue("backend", "preflight")
        self.assertEqual(self.client.run(raw)["state"], "completed")
        self.assertFalse(self.host.started or self.host.pulled)
        self.assertNotIn("activation_intent", self.phases())

    def test_prior_match_then_revoke_or_expire(self):
        raw = self.issue()
        self.assertEqual(execution.record("check", raw=raw)["status"], "matched")
        with patch.object(time, "time", return_value=json.loads(raw)["expires_at"]), self.assertRaisesRegex(approval.Refusal, "inactive"):
            self.client.run(raw)
        self.revoke()
        with self.assertRaisesRegex(approval.Refusal, "revoked"):
            self.client.run(raw)
        self.assertEqual(self.state(), "approved")
        self.assertEqual(self.calls_to_engine, 0)

    def test_revocation_wins_concurrent_claim(self):
        raw = self.issue()
        reserved, release = threading.Event(), threading.Event()
        def revoke_first():
            with closing(sqlite3.connect(self.store)) as db, db:
                db.execute("BEGIN EXCLUSIVE")
                db.execute("INSERT INTO revocations VALUES(?,1,1)", (self.rid,))
                reserved.set()
                self.assertTrue(release.wait(5))
        opening = threading.Event()
        original = ledger.admission.open_ledger
        def opening_store(path, **kw):
            if path == self.store:
                opening.set()
            return original(path, **kw)
        with ThreadPoolExecutor(2) as pool, patch.object(ledger.admission, "open_ledger", side_effect=opening_store):
            writer = pool.submit(revoke_first)
            self.assertTrue(reserved.wait(5))
            claim = pool.submit(self.client.run, raw)
            try:
                self.assertTrue(opening.wait(5))
            finally:
                release.set()
            writer.result()
            with self.assertRaisesRegex(approval.Refusal, "revoked"):
                claim.result()
        self.assertEqual(self.state(), "approved")
        self.assertEqual(self.calls_to_engine, 0)

    def test_claim_wins_concurrent_revocation_then_activation_refused(self):
        raw = self.issue()
        read, writing, committed = threading.Event(), threading.Event(), threading.Event()
        def writer():
            self.assertTrue(read.wait(5))
            # Separate processes mirror the operator and worker and avoid sharing SQLite VFS file handles.
            script = """
import sqlite3, sys
with sqlite3.connect(sys.argv[1], timeout=5) as db:
    db.execute("BEGIN IMMEDIATE")
    db.execute("INSERT INTO revocations VALUES(?,1,1)", (sys.argv[2],))
    print("reserved", flush=True)
"""
            with subprocess.Popen([sys.executable, "-I", "-c", script, str(self.store), self.rid],
                                  stdout=subprocess.PIPE, text=True) as process:
                self.assertEqual(process.stdout.readline(), "reserved\n")
                writing.set()
                self.assertEqual(process.wait(timeout=5), 0)
            committed.set()
        def point(stage):
            if stage == "signed_read":
                read.set()
                self.assertTrue(writing.wait(5))
                self.assertFalse(committed.is_set())
            elif stage == "engine_entry":
                self.assertTrue(committed.wait(5))
        self.point = point
        with ThreadPoolExecutor(1) as pool:
            pending = pool.submit(writer)
            try:
                result = self.client.run(raw)
            finally:
                pending.result()
        self.assertEqual(result["state"], "outcome_uncertain")
        self.assertNotIn("activation_intent", self.phases())
        self.assertFalse(self.host.started)

    def test_later_revocation_cannot_reverse_authorized_activation(self):
        raw = self.issue()
        def revoke(stage):
            if stage == "after_intent":
                self.assertEqual(self.state(), "activation_intent")
                self.revoke()
        self.point = revoke
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertEqual(self.host.started, ["frontend"])
        with self.assertRaisesRegex(approval.Refusal, "review_not_authorized"):
            self.client.reconcile(self.rid)
        with patch.object(self.client, "review_authority", return_value="fixture-reviewer"):
            self.assertEqual(self.client.reconcile(self.rid)["state"], "completed")
        self.assertEqual(self.calls_to_engine, 1)

    def test_expiry_during_preflight(self):
        raw = self.issue(mode="preflight")
        with patch.object(time, "time", return_value=operator.NOW) as clock:
            def expire(stage):
                if stage == "before_intent":
                    clock.return_value = json.loads(raw)["expires_at"]
            self.point = expire
            self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertFalse(self.host.started)

    def test_failed_claim_commit(self):
        raw = self.issue()
        self.fail_commit("started")
        with self.assertRaisesRegex(approval.Refusal, "ledger_unavailable"):
            self.client.run(raw)
        self.assertEqual(self.phases(), ["approved"])
        self.assertEqual(self.calls_to_engine, 0)

    def test_failed_intent_commit(self):
        raw = self.issue()
        before = self.env.read_bytes()
        self.fail_commit("activation_intent")
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertEqual(self.env.read_bytes(), before)
        self.assertNotIn("activation_intent", self.phases())

    def test_journal_failure_before_authorization(self):
        raw = self.issue()
        original = engine.save_record
        def persist(path, record):
            if record["status"] == "applying":
                raise OSError("fixture")
            original(path, record)
        before = self.env.read_bytes()
        with patch.object(engine, "save_record", side_effect=persist):
            self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertNotIn("activation_intent", self.phases())
        self.assertEqual(self.env.read_bytes(), before)

    def interrupted(self, stage, expected):
        peer = self.issue(key="a")
        raw = self.issue()
        before = self.env.read_bytes()
        self.crash(stage)
        with self.assertRaises(SimulatedExit):
            self.client.run(raw)
        self.assertEqual(json.loads(self.journal.read_bytes())["status"], "applying")
        self.assertEqual(self.state(), expected)
        self.assertEqual(self.env.read_bytes(), before)
        self.restart()
        self.assertEqual(self.client.recover(self.rid)["state"], "outcome_uncertain")
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        with self.assertRaisesRegex(approval.Refusal, "target_blocked"):
            self.client.run(peer)
        self.assertEqual(self.calls_to_engine, 1)

    def test_crash_between_journal_and_intent(self):
        self.interrupted("before_intent", "started")

    def test_crash_before_replacement(self):
        self.interrupted("after_intent", "activation_intent")

    def test_crash_after_replacement(self):
        raw = self.issue()
        before = self.env.read_bytes()
        sync_dir = engine.sync_dir
        def crash_after(directory):
            if directory == self.base and self.env.read_bytes() != before:
                raise SimulatedExit()
            sync_dir(directory)
        with patch.object(engine, "sync_dir", side_effect=crash_after), self.assertRaises(SimulatedExit):
            self.client.run(raw)
        self.assertEqual(self.state(), "activation_intent")
        self.assertFalse(self.host.started)
        self.assertEqual(self.client.recover(self.rid)["state"], "outcome_uncertain")

    def test_partial_activation(self):
        raw = self.issue(scope="full")
        self.host.start_failure = "frontend"
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertEqual(self.host.rows["backend"]["Config"]["Image"], self.new["backend"]["ref"])
        self.assertEqual(self.host.rows["frontend"]["Config"]["Image"], self.old["frontend"]["ref"])

    def test_conflicting_journal_cannot_authorize(self):
        raw = self.issue()
        def corrupt(stage):
            if stage == "before_intent":
                record = json.loads(self.journal.read_bytes())
                record["execution"]["scope"] = "full"
                self.journal.write_bytes(approval.encode(record))
        self.point = corrupt
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertNotIn("activation_intent", self.phases())

    def test_schema_failure(self):
        raw = self.issue()
        self.host.needs_migration = True
        self.assertEqual(self.client.run(raw)["state"], "failed_before_activation")
        self.assertNotIn("activation_intent", self.phases())

    def test_health_check_failure(self):
        raw = self.issue()
        self.host.broken_https = True
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")

    def test_baseline_and_pins_rechecked(self):
        raw = self.issue()
        self.host.rows["frontend"]["Id"] = "e"*64
        with self.assertRaisesRegex(approval.Refusal, "starting_fleet_changed"):
            self.client.run(raw)
        self.host.rows["frontend"]["Id"] = self.obs["apps"]["frontend"]["container_id"]
        self.observation["health"]["https_login_200"] = False
        with self.assertRaisesRegex(approval.Refusal, "unhealthy_observation"):
            self.client.run(raw)
        self.observation["health"]["https_login_200"] = True
        def drift(stage):
            if stage == "before_intent":
                self.observation["compose_digest"] = "sha256:" + "e"*64
        self.point = drift
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertFalse(self.host.started)

    def test_standalone_status_process_has_no_providers_and_cannot_write(self):
        self.issue()
        before = self.db.read_bytes()
        script = """
import json, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from deploy.automation.rehearsal_execute import OfflineCoordinator
client = OfflineCoordinator(Path(sys.argv[2]), None, None, None, None, None, None)
print(json.dumps(client.status(sys.argv[3])))
"""
        result = subprocess.run([sys.executable, "-I", "-B", "-c", script, str(Path(__file__).resolve().parents[2]),
                                 str(self.db), self.rid], check=True, capture_output=True, timeout=5)
        status = json.loads(result.stdout)
        self.assertEqual(set(status), {"target", "journal_id", "request_id", "fingerprint", "state"})
        self.assertEqual(status, self.client.status(self.rid))
        self.assertEqual(before, self.db.read_bytes())

    def test_refuses_missing_baseline_or_independent_manifest(self):
        raw = self.issue()
        with patch.object(self.client, "evidence_for", side_effect=KeyError("private diagnostic")), self.assertRaisesRegex(
                approval.Refusal, "^missing_evidence$"):
            self.client.run(raw)
        evidence = self.evidence(self.rid)
        with patch.object(self.client, "evidence_for", return_value=replace(evidence, manifest=b"{}")), self.assertRaisesRegex(
                approval.Refusal, "manifest_digest_mismatch"):
            self.client.run(raw)
        for value in ({"scope": "backend"}, {"path": "/tmp/override"}, {"command": "id"}, {"env": {}}):
            with self.subTest(value=value), self.assertRaises(approval.Refusal):
                self.client.run(approval.encode(dict(json.loads(raw), **value)))
        self.assertEqual(self.phases(), ["approved"])
        self.assertEqual(self.calls_to_engine, 0)

    def test_rejects_changed_signature_and_synthetic_baseline_at_claim(self):
        raw = self.issue()
        self.observation["kind"] = "synthetic"
        with self.assertRaisesRegex(approval.Refusal, "invalid_observation"):
            self.client.run(raw)
        self.observation["kind"] = self.obs["kind"]
        with closing(sqlite3.connect(self.store)) as db, db:
            (decision,) = db.execute("SELECT decision FROM approvals").fetchone()
            db.execute("UPDATE approvals SET signature=?", (operator.sign(self.key, decision, approval.NAMESPACE),))
        with self.assertRaisesRegex(approval.Refusal, "invalid_signature"):
            self.client.run(raw)
        self.assertEqual(self.calls_to_engine, 0)

    def test_production_host_cannot_use_offline_checkpoint_interface(self):
        with self.assertRaisesRegex(engine.Refused, "require simulated"), patch.object(engine, "checked_files") as files:
            engine._plan_release(engine.Host(self.base), self.base, self.new, engine.APPS, True,
                                 None, False, checkpoints=object())
        files.assert_not_called()

    def test_success_exit_with_only_unrelated_healthy_record_holds_target(self):
        raw = self.issue()
        simulate = self.simulate
        def hide(plan, checkpoints, manifest):
            simulate(plan, checkpoints, manifest)
            self.journal.rename(self.journal.with_name("0"*32 + ".json"))
        with patch.object(self, "simulate", side_effect=hide):
            self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertEqual(self.calls_to_engine, 1)

    def test_replaced_peer_after_successful_engine_is_uncertain(self):
        raw = self.issue()
        simulate = self.simulate
        def replace_peer(plan, checkpoints, manifest):
            simulate(plan, checkpoints, manifest)
            self.host.rows["postgres"]["Id"] = "other"
        with patch.object(self, "simulate", side_effect=replace_peer):
            self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")

    def test_target_lock_blocks_second_claim_and_recovery(self):
        peer = self.issue(key="a")
        raw = self.issue()
        entered, release = threading.Event(), threading.Event()
        def pause(stage):
            if stage == "engine_entry":
                entered.set()
                self.assertTrue(release.wait(5))
        self.point = pause
        with ThreadPoolExecutor(1) as pool:
            pending = pool.submit(self.client.run, raw)
            try:
                self.assertTrue(entered.wait(5))
                for method, arg in ((self.client.run, peer), (self.client.recover, self.rid)):
                    with self.assertRaisesRegex(approval.Refusal, "target_busy"):
                        method(arg)
            finally:
                release.set()
            self.assertEqual(pending.result()["state"], "completed")
        self.assertEqual(self.calls_to_engine, 1)

    def test_visible_healthy_rename_without_confirmed_directory_sync_is_uncertain(self):
        raw = self.issue()
        original = engine.save_record
        def failed_sync(path, record):
            if record["status"] == "healthy":
                path.write_bytes(approval.encode(record))
                raise OSError("fixture fsync failure")
            if record["status"] == "failed":
                raise OSError("fixture storage unavailable")
            original(path, record)
        with patch.object(engine, "save_record", side_effect=failed_sync):
            self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertEqual(json.loads(self.journal.read_bytes())["status"], "healthy")

    def test_signed_and_unsigned_ledgers_are_disjoint(self):
        raw = self.issue()
        unsigned = self.root / "unsigned.sqlite"
        ledger.initialize(unsigned, self.marker)
        original = unsigned.read_bytes()
        with patch.object(self.client, "ledger", unsigned), self.assertRaisesRegex(approval.Refusal, "wrong_execution_ledger"):
            self.client.prepare(raw)
        self.assertEqual(unsigned.read_bytes(), original)
        legacy = ledger.Simulation(self.db, None, None, None, None, None)
        with self.assertRaisesRegex(approval.Refusal, "wrong_execution_ledger"):
            legacy.recover(self.rid)
