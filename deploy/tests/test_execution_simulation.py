"""Phase 2.3. All host observations are JSON fixtures in a private temporary directory."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch

from deploy.automation import execution_simulation as sim
from deploy.automation import rehearsal_request as admission


TARGET = "rehearsal-" + "1" * 32


def image_pair(first, second):
    return tuple("ghcr.io/azuneko1110/mortis-ai-" + svc + "@sha256:" + char * 64
                 for svc, char in zip(("frontend", "backend"), (first, second)))


BASE = image_pair("1", "2")
RELEASE = image_pair("3", "4")


class SimulatedExit(BaseException):
    """Unwinds the simulated process without normal engine completion or ledger finalization."""


class FixtureHost:
    def __init__(self, directory):
        self.directory = directory
        self.live = directory / "fleet.json"
        self.config = directory / "active.json"

    def initialize(self):
        self.config.write_text(json.dumps(BASE))
        self.live.write_text(json.dumps({"refs": BASE, "ids": ["web0", "api0", "proxy0", "db0"],
                                        "healthy": True, "clean": True}))

    def journal(self, jid):
        return self.directory / (jid + ".json")

    def observe(self, jid):
        live = json.loads(self.live.read_bytes())
        path = self.journal(jid)
        return sim.Observation(tuple(json.loads(self.config.read_bytes())), tuple(live["refs"]),
                               tuple(live["ids"]), live["healthy"], live["clean"],
                               json.loads(path.read_bytes()) if path.exists() else None)


class FakeEngine:
    """Fixed in-process model. Hooks are injected by tests, never decoded from requests."""
    def __init__(self, host, checkpoint):
        self.host = host
        self.checkpoint = checkpoint
        self.calls = 0

    def run(self, plan, mark_activation):
        self.calls += 1
        path = self.host.journal(plan.journal_id)
        journal = {"identity": plan.journal_identity(), "phase": "checking", "checks_passed": False}
        with path.open("x") as output:
            json.dump(journal, output)
        self.checkpoint("entered")
        if self.checkpoint("preflight") == "refuse":
            journal["phase"] = "stopped_before_activation"
            path.write_text(json.dumps(journal))
            raise ValueError("simulated refusal")
        if plan.mode == "apply" and plan.baseline != plan.desired:
            journal["phase"] = "applying"
            path.write_text(json.dumps(journal))
            self.checkpoint("before_intent")
            mark_activation()
            self.checkpoint("after_intent")
            self.host.config.write_text(json.dumps(plan.desired))
            self.checkpoint("after_config")
            live = json.loads(self.host.live.read_bytes())
            for index, ref in enumerate(plan.desired):
                if ref != plan.baseline[index]:
                    live["ids"][index] = plan.journal_id + str(index)
            live["refs"] = plan.desired
            self.host.live.write_text(json.dumps(live))
        journal.update(phase="healthy_apply" if plan.mode == "apply" else "verified_preflight", checks_passed=True)
        path.write_text(json.dumps(journal))
        self.checkpoint("after_journal")


class ExecutionTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.db = self.root / "ledger"
        self.approvals = self.root / "approvals"
        self.approvals.mkdir(mode=0o700)
        self.host = FixtureHost(self.root)
        self.host.initialize()
        self.bundles = {}
        self.permits = {}
        self.checkpoint = lambda stage: None
        sim.initialize(self.db, TARGET)
        clock = patch.object(sim.time, "time", return_value=1100)
        self.clock = clock.start()
        self.addCleanup(clock.stop)
        self.restart()

    def restart(self):
        host = FixtureHost(self.root)
        self.engine = FakeEngine(host, lambda stage: self.checkpoint(stage))
        self.client = sim.Simulation(self.db, self.approvals, self.bundles.get, self.engine,
                                     host.observe, lambda plan: self.permits.get(plan.journal_id))

    def approve(self, mode="apply", scope="full", key=1, pair=RELEASE):
        rid = f"{key:032x}"
        manifest = json.dumps({"commit": "a" * 40, "run": "https://github.com/azuneko1110/mortis-ai/actions/runs/73/attempts/2",
                               "images": dict(zip(("FRONTEND", "BACKEND"), pair))}).encode()
        req = {"request_id": rid, "version": 1, "target": TARGET, "scope": scope, "mode": mode,
               "issued_at": 1000, "expires_at": 1300, "commit": "a" * 40, "publisher_attempt": 2,
               "publisher_run_id": 73, "frontend_image": pair[0], "backend_image": pair[1],
               "artifact_id": 17, "archive_digest": "sha256:" + "b" * 64,
               "manifest_digest": "sha256:" + hashlib.sha256(manifest).hexdigest(),
               "verifier_run_id": 19, "verifier_attempt": 1, "verifier_sha": "c" * 40}
        raw = json.dumps(req).encode()
        path = self.approvals / (rid + ".json")
        path.write_bytes(raw)
        path.chmod(0o600)
        self.bundles[rid] = sim.Bundle(manifest, BASE, "sha256:" + "d" * 64)
        return raw, rid

    def events(self, rid):
        with sim._transaction(self.db, readonly=True) as db:
            return [r["state"] for r in db.execute("SELECT state FROM execution_events WHERE request_id=? ORDER BY sequence", (rid,))]

    def crash_at(self, point):
        def checkpoint(stage):
            if stage == point:
                raise SimulatedExit()
        self.checkpoint = checkpoint

    def interrupted(self, point):
        raw, rid = self.approve()
        self.client.prepare(raw)
        self.crash_at(point)
        with self.assertRaises(SimulatedExit):
            self.client.run(raw)
        self.restart()
        return raw, rid

    def test_preflight_checks_without_activation(self):
        raw, rid = self.approve(mode="preflight")
        self.client.prepare(raw)
        result = self.client.run(raw)
        self.assertEqual(result["state"], "completed")
        self.assertEqual(self.events(rid), ["approved", "started", "completed"])
        self.assertEqual(self.host.observe(result["journal_id"]).configured, BASE)

    def test_frontend_apply_and_committed_boundaries(self):
        raw, rid = self.approve(scope="frontend")
        self.client.prepare(raw)
        points = []
        def checkpoint(stage):
            if stage in ("entered", "after_intent", "after_config"):
                points.append((stage, self.client.status(rid)["state"], tuple(json.loads(self.host.config.read_text()))))
        self.checkpoint = checkpoint
        self.assertEqual(self.client.run(raw)["state"], "completed")
        self.assertEqual(points, [("entered", "started", BASE), ("after_intent", "activation_intent", BASE),
                                  ("after_config", "activation_intent", (RELEASE[0], BASE[1]))])
        self.assertEqual(self.events(rid), ["approved", "started", "activation_intent", "completed"])

    def test_noop_apply(self):
        raw, rid = self.approve(pair=BASE)
        self.client.prepare(raw)
        self.assertEqual(self.client.run(raw)["state"], "completed")
        self.assertNotIn("activation_intent", self.events(rid))

    def test_admission_receipt_and_untrusted_request_cannot_run(self):
        raw, rid = self.approve()
        self.assertEqual(admission.submit(raw, approvals=self.approvals, ledger=self.db)["status"], "recorded_offline")
        with self.assertRaisesRegex(sim.Refusal, "unknown_execution"):
            self.client.run(raw)
        self.client.prepare(raw)
        other = json.dumps(dict(json.loads(raw), scope="frontend")).encode()
        with self.assertRaisesRegex(sim.Refusal, "conflicting_identity"):
            self.client.run(other)
        self.assertEqual(self.events(rid), ["approved"])
        self.assertEqual(self.engine.calls, 0)

    def test_duplicate_prepare_and_conflicting_reapproval(self):
        raw, rid = self.approve()
        first = self.client.prepare(raw)
        self.assertEqual(self.client.prepare(raw), first)
        other, _ = self.approve(mode="preflight")
        with self.assertRaisesRegex(sim.Refusal, "conflicting_identity"):
            self.client.prepare(other)
        self.assertEqual(self.events(rid), ["approved"])

    def test_wrong_manifest_or_contract_fails_closed(self):
        raw, rid = self.approve()
        self.client.prepare(raw)
        bundle = self.bundles[rid]
        self.bundles[rid] = sim.Bundle(bundle.manifest + b" ", BASE, bundle.contract_digest)
        with self.assertRaisesRegex(sim.Refusal, "manifest_digest_mismatch"):
            self.client.run(raw)
        self.bundles[rid] = sim.Bundle(bundle.manifest, BASE, "sha256:" + "9"*64)
        with self.assertRaisesRegex(sim.Refusal, "conflicting_identity"):
            self.client.run(raw)
        self.assertEqual(self.engine.calls, 0)

    def test_crash_before_execution_requires_explicit_start(self):
        raw, rid = self.approve()
        self.client.prepare(raw)
        self.restart()
        self.assertEqual(self.client.recover(rid)["state"], "approved")
        self.assertEqual(self.engine.calls, 0)
        self.assertEqual(self.client.run(raw)["state"], "completed")

    def test_crash_immediately_before_intent(self):
        raw, rid = self.interrupted("before_intent")
        self.assertEqual(self.client.status(rid)["state"], "started")
        self.assertEqual(self.client.recover(rid)["state"], "outcome_uncertain")
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertEqual(self.engine.calls, 0)

    def test_exit_after_started_commit_before_first_journal(self):
        raw, rid = self.approve()
        self.client.prepare(raw)
        with patch.object(self.engine, "run", side_effect=SimulatedExit), self.assertRaises(SimulatedExit):
            self.client.run(raw)
        self.restart()
        result = self.client.recover(rid)
        self.assertEqual(result["state"], "outcome_uncertain")
        self.assertFalse(self.host.journal(result["journal_id"]).exists())
        self.permits[result["journal_id"]] = "fixture-operator"
        self.assertEqual(self.client.reconcile(rid)["state"], "reconciliation_required")

    def test_crash_immediately_after_intent_holds_entire_target_after_restart(self):
        raw, rid = self.interrupted("after_intent")
        self.assertEqual(self.client.run(raw)["state"], "activation_intent")
        self.assertEqual(self.client.recover(rid)["state"], "outcome_uncertain")
        self.restart()
        next_raw, _ = self.approve(key=2, mode="preflight")
        with self.assertRaisesRegex(sim.Refusal, "target_blocked"):
            self.client.prepare(next_raw)
        self.assertEqual(tuple(json.loads(self.host.config.read_bytes())), BASE)
        self.assertEqual(self.engine.calls, 0)

    def test_lost_response_returns_original_completion_after_expiry_and_revocation(self):
        raw, rid = self.approve()
        self.client.prepare(raw)
        completed = self.client.run(raw)
        # Discard the response and reconnect with an entirely new coordinator.
        self.restart()
        self.clock.return_value = 2000
        (self.approvals / (rid + ".json")).unlink()
        self.assertEqual(self.client.status(rid), completed)
        self.assertEqual(self.client.run(raw), completed)
        self.assertEqual(self.engine.calls, 0)

    def test_verified_failure_before_activation_terminal(self):
        raw, rid = self.approve()
        self.client.prepare(raw)
        self.checkpoint = lambda stage: "refuse" if stage == "preflight" else None
        self.assertEqual(self.client.run(raw)["state"], "failed_before_activation")
        self.assertEqual(self.client.run(raw)["state"], "failed_before_activation")
        self.assertEqual(self.engine.calls, 1)
        self.assertNotIn("activation_intent", self.events(rid))

    def test_preflight_failure_without_healthy_baseline_is_uncertain(self):
        raw, _ = self.approve()
        self.client.prepare(raw)
        def fail(stage):
            if stage == "preflight":
                live = json.loads(self.host.live.read_bytes())
                self.host.live.write_text(json.dumps(dict(live, healthy=False)))
                return "refuse"
        self.checkpoint = fail
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")

    def test_missing_peer_identity_blocks_start(self):
        raw, rid = self.approve()
        self.client.prepare(raw)
        live = json.loads(self.host.live.read_bytes())
        live["ids"][2] = None
        self.host.live.write_text(json.dumps(live))
        with self.assertRaisesRegex(sim.Refusal, "baseline_unverified"):
            self.client.run(raw)
        self.assertEqual(self.engine.calls, 0)
        self.assertEqual(self.events(rid), ["approved"])

    def test_replaced_unselected_peer_prevents_completion(self):
        raw, _ = self.approve(scope="backend")
        self.client.prepare(raw)
        def replace_peer(stage):
            if stage == "after_journal":
                live = json.loads(self.host.live.read_bytes())
                live["ids"][0] = "unexpected-web-instance"
                self.host.live.write_text(json.dumps(live))
        self.checkpoint = replace_peer
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")

    def test_failure_after_config_change_is_uncertain_even_with_pre_activation_journal(self):
        raw, rid = self.approve()
        result = self.client.prepare(raw)
        def fail(stage):
            if stage == "after_config":
                path = self.host.journal(result["journal_id"])
                journal = json.loads(path.read_text())
                path.write_text(json.dumps(dict(journal, phase="stopped_before_activation")))
                raise RuntimeError("fixture")
        self.checkpoint = fail
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertIn("activation_intent", self.events(rid))

    def test_expiration_rechecked_before_activation(self):
        raw, rid = self.approve()
        self.client.prepare(raw)
        def expire(stage):
            if stage == "before_intent":
                self.clock.return_value = 1300
        self.checkpoint = expire
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertNotIn("activation_intent", self.events(rid))
        self.assertEqual(tuple(json.loads(self.host.config.read_bytes())), BASE)

    def test_missing_applying_journal_prevents_first_change_and_blocks_prepared_peer(self):
        raw, rid = self.approve()
        peer, peer_id = self.approve(key=2)
        result = self.client.prepare(raw)
        self.client.prepare(peer)
        def lose_journal(stage):
            if stage == "before_intent":
                self.host.journal(result["journal_id"]).unlink()
        self.checkpoint = lose_journal
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertNotIn("activation_intent", self.events(rid))
        self.assertEqual(tuple(json.loads(self.host.config.read_bytes())), BASE)
        self.restart()
        with self.assertRaisesRegex(sim.Refusal, "target_blocked"):
            self.client.run(peer)
        self.assertEqual(self.client.status(peer_id)["state"], "approved")
        self.assertEqual(self.engine.calls, 0)

    def test_operator_reconciliation_requires_independent_authority_and_evidence(self):
        _, rid = self.interrupted("after_journal")
        orphan = self.client.recover(rid)
        with self.assertRaisesRegex(sim.Refusal, "review_not_authorized"):
            self.client.reconcile(rid)
        self.assertEqual(self.client.status(rid), orphan)
        self.permits[orphan["journal_id"]] = "fixture-operator"
        # A healthy journal alone is inadequate while another observer sees stale config.
        self.host.config.write_text(json.dumps(BASE))
        self.assertEqual(self.client.reconcile(rid)["state"], "reconciliation_required")
        self.restart()
        self.host.config.write_text(json.dumps(RELEASE))
        self.assertEqual(self.client.reconcile(rid)["state"], "completed")
        self.assertEqual(self.engine.calls, 0)
        with sim._transaction(self.db, readonly=True) as db:
            row = db.execute("SELECT reviewer,evidence_digest FROM execution_events ORDER BY sequence DESC").fetchone()
            self.assertEqual(row["reviewer"], "fixture-operator")
            self.assertRegex(row["evidence_digest"], "^[a-f0-9]{64}$")

    def test_missing_malformed_and_mismatched_journal_hold(self):
        _, rid = self.interrupted("after_journal")
        orphan = self.client.recover(rid)
        self.permits[orphan["journal_id"]] = "fixture-operator"
        path = self.host.journal(orphan["journal_id"])
        original = json.loads(path.read_text())
        path.unlink()
        self.assertEqual(self.client.reconcile(rid)["state"], "reconciliation_required")
        for contents in ("{", "{}", json.dumps(dict(original, checks_passed=False)),
                         json.dumps(dict(original, identity=dict(original["identity"], fingerprint="wrong")))):
            path.write_text(contents)
            self.assertEqual(self.client.reconcile(rid)["state"], "reconciliation_required")
        self.assertEqual(self.engine.calls, 0)

    def test_racing_apply_recovery_and_other_prepared_request(self):
        first, rid = self.approve()
        second, _ = self.approve(key=2)
        self.client.prepare(first)
        self.client.prepare(second)
        entered, release = threading.Event(), threading.Event()
        def wait(stage):
            if stage == "entered":
                entered.set()
                if not release.wait(5):
                    raise SimulatedExit()
        self.checkpoint = wait
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(self.client.run, first)
            try:
                self.assertTrue(entered.wait(5))
                self.assertEqual(self.client.status(rid)["state"], "started")
                for method, arg in ((self.client.run, second), (self.client.run, first), (self.client.recover, rid)):
                    with self.assertRaisesRegex(sim.Refusal, "target_busy"):
                        method(arg)
            finally:
                release.set()
            self.assertEqual(pending.result()["state"], "completed")
        self.assertEqual(self.engine.calls, 1)

    def test_invalid_transitions_leave_state_and_event_history_unchanged(self):
        raw, rid = self.approve()
        self.client.prepare(raw)
        for old, new in (("approved", "completed"), ("started", "completed"), ("approved", "unknown")):
            with self.assertRaisesRegex(sim.Refusal, "invalid_transition"), sim._transaction(self.db) as db:
                sim._transition(db, rid, old, new, "fixture")
        self.assertEqual(self.events(rid), ["approved"])

    def fail_state_write(self, state):
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute(f"""CREATE TRIGGER broken BEFORE INSERT ON execution_events WHEN NEW.state='{state}'
                        BEGIN SELECT RAISE(ABORT,'private storage detail'); END""")

    def test_failed_start_transaction_cannot_invoke_engine(self):
        raw, rid = self.approve()
        self.client.prepare(raw)
        self.fail_state_write("started")
        with self.assertRaisesRegex(sim.Refusal, "^ledger_unavailable$"):
            self.client.run(raw)
        self.assertEqual(self.engine.calls, 0)
        self.assertEqual(self.events(rid), ["approved"])
        self.assertEqual(self.client.status(rid)["state"], "approved")

    def test_failed_intent_transaction_cannot_change_live_config(self):
        raw, rid = self.approve()
        self.client.prepare(raw)
        self.fail_state_write("activation_intent")
        self.assertEqual(self.client.run(raw)["state"], "outcome_uncertain")
        self.assertEqual(tuple(json.loads(self.host.config.read_bytes())), BASE)
        self.assertNotIn("activation_intent", self.events(rid))

    def test_failed_final_transaction_remains_blocking_after_restart(self):
        raw, rid = self.approve()
        self.client.prepare(raw)
        self.fail_state_write("completed")
        with self.assertRaisesRegex(sim.Refusal, "^ledger_unavailable$"):
            self.client.run(raw)
        self.restart()
        self.assertEqual(self.client.run(raw)["state"], "activation_intent")
        self.assertEqual(self.client.recover(rid)["state"], "outcome_uncertain")
        self.assertEqual(self.engine.calls, 0)

    def test_status_neither_writes_nor_recreates_missing_storage(self):
        raw, rid = self.approve()
        self.client.prepare(raw)
        before = self.events(rid)
        self.restart()
        self.assertEqual(self.client.status(rid)["state"], "approved")
        self.assertEqual(self.events(rid), before)
        with sim._transaction(self.db, readonly=True) as db, self.assertRaises(sqlite3.OperationalError):
            db.execute("DELETE FROM executions")
        self.db.unlink()
        with self.assertRaisesRegex(sim.Refusal, "ledger_unavailable"):
            self.client.status(rid)
        self.assertFalse(self.db.exists())
