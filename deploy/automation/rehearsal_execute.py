"""A3 offline coordination. All paths, observations and the fake engine come from fixture setup.

There is deliberately no Host adapter, installed-path resolver, subprocess launcher or CLI.
"""
from contextlib import closing, contextmanager
from dataclasses import dataclass, replace
from typing import Callable
import hashlib
import json
import sqlite3
import time

from . import execution_approval as execution
from . import execution_simulation as ledger
from . import operator_approval as approval
from . import rehearsal_request as admission
from .rehearsal_request import Refusal, require


FIXTURE_LEDGER_ID = 0x41334C31  # A3L1, distinct from both the unsigned simulator and the approval store.


def initialize(path, target):
    """Create a fresh fixture ledger with A3 evidence storage. Never upgrade an existing ledger."""
    execution.check_target(target)
    ledger.initialize(path, target)
    with ledger._transaction(path) as db:
        db.execute(f"PRAGMA application_id={FIXTURE_LEDGER_ID}")
        db.execute("CREATE TABLE observations(digest TEXT PRIMARY KEY, snapshot TEXT NOT NULL)")
        db.execute("""CREATE TABLE signed_starts(request_id TEXT PRIMARY KEY REFERENCES executions(request_id),
                   revisions TEXT NOT NULL, observation_digest TEXT NOT NULL REFERENCES observations(digest))""")


@dataclass(frozen=True)
class SignedBundle(ledger.Bundle):
    revisions: tuple = ()


def remember(db, seen):
    if seen is not None:
        # Only trusted fixture observations are archived; raw service environments are outside this interface.
        db.execute("INSERT OR IGNORE INTO observations VALUES(?,?)",
                   (admission.fingerprint(vars(seen)), approval.encode(vars(seen)).decode("ascii")))


@dataclass(frozen=True)
class Evidence:
    target: str
    policy: dict
    signed_observation: bytes  # Independent administrator copy used at collection.
    current_observation: bytes  # Fresh inspection of fixture target, files, fleet and health.
    manifest: bytes  # Independent copy of verified publisher bytes.


@dataclass(frozen=True)
class SignedPlan(ledger.Plan):
    scope: str
    commit: str
    candidate: tuple

    def journal_identity(self):
        return {"target": self.target, "request_id": self.request_id, "fingerprint": self.fingerprint,
                "decision_sha256": self.bundle_digest, "scope": self.scope, "mode": self.mode,
                "journal_id": self.journal_id, "previous": list(self.baseline), "candidate": list(self.candidate),
                "desired": list(self.desired), "commit": self.commit}


@dataclass(frozen=True)
class Checkpoints:
    plan: SignedPlan
    verified: Callable[[], None]  # Called by the engine after preflight and journal fsync.
    finished: Callable[[], None]  # After the terminal journal file and its parent directory have synced.

    @property
    def journal_id(self):
        return self.plan.journal_id

    def journal_identity(self):
        return self.plan.journal_identity()


def journal_matches(plan, record, revisions):
    if not isinstance(record, dict) or record.get("id") != plan.journal_id or record.get("rollback_of") is not None:
        return False
    pairs = zip(ledger.SERVICES, plan.baseline, plan.desired)
    changed = [svc for svc, old, new in pairs if old != new]
    if (record.get("changed") != changed[::-1] or "rollback_of" not in record
            or record.get("execution") != plan.journal_identity()):
        return False
    for field, pair in (("previous", plan.baseline), ("release", plan.candidate), ("target", plan.desired)):
        values = record.get(field)
        if not isinstance(values, dict) or set(values) != set(ledger.SERVICES):
            return False
        for service, ref, previous_revision in zip(ledger.SERVICES, pair, revisions):
            item = values[service]
            if not isinstance(item, dict) or item.get("ref") != ref:
                return False
            selected = plan.scope in (service, "full")
            expected = plan.commit if field == "release" or (field == "target" and selected) else previous_revision
            if item.get("commit") != expected:
                return False
    return True


class OfflineCoordinator(ledger.ExecutionLedger):
    ledger_id = FIXTURE_LEDGER_ID

    def __init__(self, fixture_ledger, fixture_store, signers, evidence_for, observe, fixture_engine, reviewer):
        self.ledger = fixture_ledger
        self.store = fixture_store
        self.signers = signers
        self.evidence_for = evidence_for
        self.observe = observe
        self.engine = fixture_engine
        self.review_authority = reviewer

    def prepare(self, raw):
        with ledger._host_lock(self.ledger):
            return super().prepare(raw)

    @contextmanager
    def _approval_snapshot(self, target):
        # A SHARED lock in DELETE mode excludes the revoker's COMMIT even if it already
        # has a RESERVED writer lock. Keep this connection open through the ledger COMMIT.
        try:
            with closing(admission.open_ledger(self.store, readonly=True)) as store, store:
                store.execute("PRAGMA query_only=ON")
                store.execute("BEGIN")
                require(store.execute("PRAGMA journal_mode").fetchone() == ("delete",), "unsafe_journal")
                require(store.execute("PRAGMA application_id").fetchone() == (execution.STORE_ID,), "wrong_store")
                require(store.execute("SELECT target FROM instance").fetchall() == [(target,)],
                        "wrong_target")
                yield store
        except (sqlite3.Error, OSError):
            raise Refusal("authorization_unavailable") from None

    @contextmanager
    def _gate(self, request, phase):
        with self._approval_snapshot(request["target"]) as store, self._transaction() as db:
            self._ledger_policy(db, request)
            yield db, lambda: self._signed_bundle(store, request)
            require(request["issued_at"] <= int(time.time()) < request["expires_at"], "approval_inactive")

    @contextmanager
    def _finish_gate(self, plan, reviewer):
        if reviewer:
            with super()._finish_gate(plan, reviewer) as gate:
                yield gate
            return
        with self._approval_snapshot(plan.target) as store, self._transaction() as db:
            revoked = store.execute("SELECT 1 FROM revocations WHERE id=?", (plan.request_id,)).fetchone()
            yield db, revoked is not None

    def _signed_bundle(self, store, request):
        rid = request["request_id"]
        require(store.execute("SELECT 1 FROM revocations WHERE id=?", (rid,)).fetchone() is None, "approval_revoked")
        row = store.execute("SELECT decision,signature FROM approvals WHERE id=?", (rid,)).fetchone()
        require(row is not None, "unknown_approval")
        raw, signature = row
        return self._verify_copy(raw, signature, request)

    def _verify_copy(self, raw, signature, request):
        rid = request["request_id"]
        approval.verify_signature(raw, signature, self.signers, principal=execution.PRINCIPAL,
                                  namespace=execution.NAMESPACE)
        scan_started = int(time.time())
        try:
            evidence = self.evidence_for(rid)
        except (OSError, ValueError, KeyError, TypeError):
            raise Refusal("missing_evidence") from None
        require(isinstance(evidence, Evidence) and evidence.target == request["target"], "missing_evidence")
        policy = evidence.policy
        now = int(time.time())
        observed_at = execution.validate_evidence(policy, evidence.target, evidence.signed_observation, now)
        require(observed_at <= request["issued_at"] and
                request["expires_at"] <= observed_at + admission.MAX_APPROVAL_SECONDS, "observation_inactive")
        authorized = approval._validate_decision(raw, policy, now, execution.NAMESPACE)
        require(authorized == request, "request_mismatch")
        admission.match_manifest_bytes(approval.encode(request), evidence.manifest)
        require(approval.object_from(raw)["manifest"].encode() == evidence.manifest, "manifest_mismatch")
        # A new timestamp is expected. Every identity, health check and reviewed pin must still agree.
        current = evidence.current_observation
        live_policy = dict(policy, observation_digest=execution.digest(current))
        observed_now = execution.validate_evidence(live_policy, evidence.target, current, now)
        before, live = map(approval.object_from, (evidence.signed_observation, current))
        require(scan_started <= observed_now and dict(before, observed_at=observed_now) == live, "starting_fleet_changed")
        baseline = tuple(policy["baseline"][svc] for svc in ledger.SERVICES)
        ids = tuple(live["apps"][svc]["container_id"] for svc in ledger.SERVICES)
        revisions = tuple(live["apps"][svc]["revision"] for svc in ledger.SERVICES)
        bundle = SignedBundle(evidence.manifest, baseline, policy["contract_digest"], ids, revisions)
        return bundle, hashlib.sha256(raw).hexdigest()

    def _start(self, db, rid, seen, bundle):
        super()._start(db, rid, seen, bundle)
        remember(db, seen)
        db.execute("INSERT INTO signed_starts VALUES(?,?,?)",
                   (rid, json.dumps(bundle.revisions), admission.fingerprint(vars(seen))))

    def _plan(self, row):
        base = super()._plan(row)
        req = json.loads(row["request_json"])
        return SignedPlan(**vars(base), scope=req["scope"], commit=req["commit"],
                          candidate=tuple(req[svc + "_image"] for svc in ledger.SERVICES))

    def _invoke(self, plan, request, bundle):
        checkpoints = Checkpoints(plan, lambda: self._verified(plan, request), lambda: self._finished(plan))
        self.engine.simulate(plan, checkpoints, bundle.manifest)

    def _verified(self, plan, request):
        changed_apply = plan.mode == "apply" and plan.desired != plan.baseline
        with self._gate(request, "activation" if changed_apply else "verify") as (db, authorize):
            bundle, digest = authorize()
            require(digest == plan.bundle_digest and bundle.app_ids == plan.initial_ids[:2], "conflicting_identity")
            seen = self._observation(plan.journal_id)
            require(seen is not None and seen.configured == seen.running == plan.baseline
                    and seen.instance_ids == plan.initial_ids and seen.healthy is True and seen.clean is True
                    and journal_matches(plan, seen.journal, bundle.revisions)
                    and seen.journal.get("status") == ("applying" if changed_apply else "checking"),
                    "checkpoint_unverified")
            require(ledger._get_row(db, plan.request_id)["state"] == "started", "invalid_transition")
            remember(db, seen)
            digest = admission.fingerprint(vars(seen))
            if changed_apply:
                ledger._transition(db, plan.request_id, "started", "activation_intent", "engine_verified",
                                   evidence_digest=digest)
            else:
                ledger._event(db, plan.request_id, "started", "engine_verified", evidence_digest=digest)

    def _finished(self, plan):
        # A readable rename alone does not prove that the directory fsync returned successfully.
        seen = self._observation(plan.journal_id)
        with self._transaction() as db:
            state = ledger._get_row(db, plan.request_id)["state"]
            require(state in ("started", "activation_intent") and seen is not None
                    and isinstance(seen.journal, dict), "final_evidence_unavailable")
            ledger._event(db, plan.request_id, state, "final_journal_synced",
                          evidence_digest=admission.fingerprint(seen.journal))

    def _result(self, db, plan, seen, activated):
        row = db.execute("SELECT revisions FROM signed_starts WHERE request_id=?", (plan.request_id,)).fetchone()
        remember(db, seen)
        if seen is None or row is None or not journal_matches(plan, seen.journal, json.loads(row[0])):
            return "outcome_uncertain"
        status = seen.journal.get("status")
        verified = db.execute("SELECT 1 FROM execution_events WHERE request_id=? AND reason='engine_verified'",
                              (plan.request_id,)).fetchone()
        if status == "failed" and seen.journal.get("failure_checkpoint") == "checking" and not activated:
            journal = {"identity": plan.journal_identity(), "phase": "stopped_before_activation"}
            return ledger._result_from_evidence(plan, replace(seen, journal=journal), False)
        # A generic failed record cannot prove which side of replacement was reached.
        phases = {"healthy": "healthy_apply", "verified_preflight": "verified_preflight"}
        synced = db.execute("SELECT 1 FROM execution_events WHERE request_id=? AND reason='final_journal_synced' "
                            "AND evidence_digest=?", (plan.request_id, admission.fingerprint(seen.journal))).fetchone()
        if not verified or not synced or not isinstance(status, str) or status not in phases:
            return "outcome_uncertain"
        journal = {"identity": plan.journal_identity(), "phase": phases[status], "checks_passed": True}
        return ledger._result_from_evidence(plan, replace(seen, journal=journal), activated)
