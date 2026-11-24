"""Local simulation ledger. All adapters are supplied by trusted test setup. No CLI or worker."""
from contextlib import closing, contextmanager
from dataclasses import dataclass
import fcntl
import json
import os
import sqlite3
import time
import uuid

from . import rehearsal_request as admission
from .rehearsal_request import Refusal, require


TRANSITIONS = {
    "approved": {"started"},
    "started": {"activation_intent", "completed", "failed_before_activation", "outcome_uncertain"},
    "activation_intent": {"completed", "outcome_uncertain"},
    "outcome_uncertain": {"reconciliation_required"},
    "reconciliation_required": {"completed", "failed_before_activation"},
    "completed": set(),
    "failed_before_activation": set(),
}
# The exclusive active slot is also the durable target-wide hold in the two review states.
ACTIVE = "('started','activation_intent','outcome_uncertain','reconciliation_required')"
SERVICES = ("frontend", "backend")


@dataclass(frozen=True)
class Bundle:
    manifest: bytes
    baseline: tuple  # Frontend, backend immutable references from the independent approval
    contract_digest: str
    app_ids: tuple = ()  # Optional independent administrator observation, frontend then backend


@dataclass(frozen=True)
class Plan:
    target: str
    request_id: str
    fingerprint: str
    bundle_digest: str
    journal_id: str
    mode: str
    baseline: tuple
    desired: tuple
    initial_ids: tuple  # Frontend, backend, Caddy, PostgreSQL

    def journal_identity(self):
        return {"target": self.target, "request_id": self.request_id, "fingerprint": self.fingerprint,
                "bundle_digest": self.bundle_digest, "journal_id": self.journal_id, "mode": self.mode}


@dataclass(frozen=True)
class Observation:
    configured: tuple
    running: tuple
    instance_ids: tuple
    healthy: bool
    clean: bool  # No active worker/verifier or unaccounted staging
    journal: dict


@contextmanager
def _transaction(path, *, readonly=False, application_id=None):
    try:
        with closing(admission.open_ledger(path, readonly=readonly)) as db, db:
            db.row_factory = sqlite3.Row
            if readonly:
                db.execute("PRAGMA query_only=ON")
            else:
                require(db.execute("PRAGMA journal_mode").fetchone()[0] == "delete", "unexpected_journal_mode")
                db.execute("PRAGMA synchronous=EXTRA")
                db.execute("PRAGMA fullfsync=ON")
                db.execute("PRAGMA foreign_keys=ON")
                db.execute("BEGIN IMMEDIATE")
            if application_id is not None:
                require(db.execute("PRAGMA application_id").fetchone()[0] == application_id, "wrong_execution_ledger")
            yield db
    except (sqlite3.Error, OSError):
        raise Refusal("ledger_unavailable") from None


def initialize(path, target):
    """Provision only a fresh private simulation DB. Never import receipts into executions."""
    admission.initialize_ledger(path, target)
    with _transaction(path) as db:
        db.execute("""CREATE TABLE executions(
            request_id TEXT PRIMARY KEY NOT NULL, target TEXT NOT NULL, request_json TEXT NOT NULL,
            fingerprint TEXT NOT NULL, bundle_digest TEXT NOT NULL, baseline TEXT NOT NULL,
            desired TEXT NOT NULL, journal_id TEXT NOT NULL UNIQUE, initial_ids TEXT,
            state TEXT NOT NULL CHECK(state IN ('approved','started','activation_intent','completed',
                'failed_before_activation','outcome_uncertain','reconciliation_required')))""")
        db.execute(f"CREATE UNIQUE INDEX one_active_per_target ON executions(target) WHERE state IN {ACTIVE}")
        db.execute("""CREATE TABLE execution_events(
            sequence INTEGER PRIMARY KEY, request_id TEXT NOT NULL REFERENCES executions(request_id),
            at INTEGER NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL, reviewer TEXT, evidence_digest TEXT)""")


@contextmanager
def _host_lock(path):
    # A stable private directory per fixture target. Recovery must acquire the same lock as execution.
    fd = os.open(path.parent, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Refusal("target_busy") from None
        yield
    finally:
        os.close(fd)


def _event(db, rid, state, reason, reviewer=None, evidence_digest=None):
    db.execute("INSERT INTO execution_events(request_id,at,state,reason,reviewer,evidence_digest) "
               "VALUES (?,?,?,?,?,?)", (rid, int(time.time()), state, reason, reviewer, evidence_digest))


def _transition(db, rid, old, new, reason, reviewer=None, evidence_digest=None):
    require(new in TRANSITIONS.get(old, ()), "invalid_transition")
    updated = db.execute("UPDATE executions SET state=? WHERE request_id=? AND state=?", (new, rid, old))
    require(updated.rowcount == 1, "invalid_transition")
    _event(db, rid, new, reason, reviewer, evidence_digest)


def _get_row(db, rid):
    require(admission.matches(rid, r"[0-9a-f]{32}"), "invalid_request_id")
    row = db.execute("SELECT * FROM executions WHERE request_id=?", (rid,)).fetchone()
    require(row is not None, "unknown_execution")
    return row


def _status_fields(row):
    return {name: row[name] for name in ("request_id", "target", "journal_id", "fingerprint", "state")}


def _plan_from(row):
    return Plan(row["target"], row["request_id"], row["fingerprint"], row["bundle_digest"], row["journal_id"],
                json.loads(row["request_json"])["mode"], tuple(json.loads(row["baseline"])),
                tuple(json.loads(row["desired"])), tuple(json.loads(row["initial_ids"])))


def _result_from_evidence(plan, seen, activated):
    expected = plan.desired if plan.mode == "apply" else plan.baseline
    if seen is None or seen.healthy is not True or seen.clean is not True:
        return "outcome_uncertain"
    journal = seen.journal
    if not isinstance(journal, dict) or journal.get("identity") != plan.journal_identity():
        return "outcome_uncertain"
    if (not activated and journal.get("phase") == "stopped_before_activation"
            and seen.configured == seen.running == plan.baseline and seen.instance_ids == plan.initial_ids):
        return "failed_before_activation"
    expected_phase = "healthy_apply" if plan.mode == "apply" else "verified_preflight"
    if (journal.get("phase") != expected_phase or journal.get("checks_passed") is not True
            or seen.configured != expected or seen.running != expected or activated != (plan.baseline != expected)):
        return "outcome_uncertain"
    for index, old_id in enumerate(plan.initial_ids):
        if (index >= 2 or plan.baseline[index] == expected[index]) and seen.instance_ids[index] != old_id:
            return "outcome_uncertain"
    return "completed"


class ExecutionLedger:
    """Shared receipt-independent state machine. Subclasses supply the authorization gate and fixture driver."""

    ledger_id = 0

    def _transaction(self, *, readonly=False):
        return _transaction(self.ledger, readonly=readonly, application_id=self.ledger_id)

    def _observation(self, journal_id):
        try:
            seen = self.observe(journal_id)
        except (OSError, ValueError, KeyError, TypeError):
            return None
        if not isinstance(seen, Observation) or not isinstance(seen.instance_ids, tuple):
            return None
        ids = seen.instance_ids
        if len(ids) != 4 or not all(isinstance(i, str) and i for i in ids) or len(set(ids)) != 4:
            return None
        return seen

    def _ledger_policy(self, db, request):
        policy = db.execute("SELECT target,review_required FROM policy WHERE id=1").fetchone()
        require(policy and request["target"] == policy["target"], "wrong_target")
        require(policy["review_required"] == 0, "operator_review_required")
        rid = request["request_id"]
        receipt = db.execute("SELECT fingerprint FROM receipts WHERE request_id=?", (rid,)).fetchone()
        if receipt:
            require(receipt["fingerprint"] == admission.fingerprint(request), "conflicting_identity")

    def _plan(self, row):
        return _plan_from(row)

    @staticmethod
    def _available(db, target):
        active = db.execute(f"SELECT state FROM executions WHERE target=? AND state IN {ACTIVE}", (target,)).fetchone()
        require(active is None, "target_blocked")

    def prepare(self, raw):
        """Record an independently approved fake execution. An admission receipt is never consulted."""
        request = admission.parse(raw)
        rid = request["request_id"]
        fp = admission.fingerprint(request)
        with self._gate(request, "prepare") as (db, authorize):
            self._available(db, request["target"])
            bundle, digest = authorize()
            row = db.execute("SELECT fingerprint,bundle_digest FROM executions WHERE request_id=?", (rid,)).fetchone()
            if row:
                require((row["fingerprint"], row["bundle_digest"]) == (fp, digest), "conflicting_identity")
            else:
                desired = [request[svc + "_image"] if request["scope"] in (svc, "full") else ref
                           for svc, ref in zip(SERVICES, bundle.baseline)]
                db.execute("""INSERT INTO executions(request_id,target,request_json,fingerprint,bundle_digest,
                    baseline,desired,journal_id,state) VALUES(?,?,?,?,?,?,?,?,'approved')""",
                           (rid, request["target"], json.dumps(request), fp, digest, json.dumps(bundle.baseline),
                            json.dumps(desired), uuid.uuid4().hex))
                _event(db, rid, "approved", "bundle_matched")
        return self.status(rid)

    def status(self, rid):
        with self._transaction(readonly=True) as db:
            return _status_fields(_get_row(db, rid))

    def _start(self, db, rid, seen, bundle):
        db.execute("UPDATE executions SET initial_ids=? WHERE request_id=?", (json.dumps(seen.instance_ids), rid))
        _transition(db, rid, "approved", "started", "before_fake_engine")

    def run(self, raw):
        request = admission.parse(raw)
        rid = request["request_id"]
        with _host_lock(self.ledger):
            with self._transaction(readonly=True) as db:
                row = _get_row(db, rid)
                require(row["fingerprint"] == admission.fingerprint(request), "conflicting_identity")
                if row["state"] != "approved":
                    return _status_fields(row)
            with self._gate(request, "claim") as (db, authorize):
                row = _get_row(db, rid)
                require(row["fingerprint"] == admission.fingerprint(request), "conflicting_identity")
                self._available(db, row["target"])
                bundle, digest = authorize()
                require(digest == row["bundle_digest"], "conflicting_identity")
                seen = self._observation(row["journal_id"])
                require(seen is not None and seen.configured == seen.running == bundle.baseline
                        and (not bundle.app_ids or seen.instance_ids[:2] == bundle.app_ids)
                        and seen.healthy is True and seen.clean is True and seen.journal is None,
                        "baseline_unverified")
                self._start(db, rid, seen, bundle)
                plan = self._plan(_get_row(db, rid))
            try:
                self._invoke(plan, request, bundle)
            except Exception:
                # A return code/exception proves neither success nor the activation boundary.
                pass
            self._finish(plan)
        return self.status(rid)

    def _result(self, db, plan, seen, activated):
        return _result_from_evidence(plan, seen, activated)

    @contextmanager
    def _finish_gate(self, plan, reviewer):
        with self._transaction() as db:
            yield db, False

    def _finish(self, plan, reviewer=None):
        seen = self._observation(plan.journal_id)
        with self._finish_gate(plan, reviewer) as (db, withdrawn):
            old = _get_row(db, plan.request_id)["state"]
            expected_states = ("reconciliation_required",) if reviewer else ("started", "activation_intent")
            require(old in expected_states, "invalid_transition")
            activated = db.execute("SELECT 1 FROM execution_events WHERE request_id=? AND state='activation_intent'",
                                   (plan.request_id,)).fetchone() is not None
            result = self._result(db, plan, seen, activated)
            if activated and withdrawn:
                result = "outcome_uncertain"
            evidence = None if seen is None else admission.fingerprint(vars(seen))
            if reviewer and result == "outcome_uncertain":
                _event(db, plan.request_id, old, "insufficient_observations", reviewer, evidence)
                return
            reason = "revoked_in_flight" if activated and withdrawn else "observations_checked"
            _transition(db, plan.request_id, old, result, reason, reviewer, evidence)

    def recover(self, rid):
        """Inspect an abandoned slot after reacquiring the host lock. Never reenter the engine."""
        with _host_lock(self.ledger), self._transaction() as db:
            old = _get_row(db, rid)["state"]
            if old in ("started", "activation_intent"):
                _transition(db, rid, old, "outcome_uncertain", "interrupted_execution")
        return self.status(rid)

    def reconcile(self, rid):
        """Local operator boundary. Authority and observations come only from setup-owned adapters."""
        with _host_lock(self.ledger):
            with self._transaction(readonly=True) as db:
                row = _get_row(db, rid)
                require(row["state"] in ("outcome_uncertain", "reconciliation_required"), "invalid_transition")
                plan = self._plan(row)
            reviewer = self.review_authority(plan)
            require(admission.matches(reviewer, r"[a-z][a-z0-9_-]{0,31}"), "review_not_authorized")
            with self._transaction() as db:
                if row["state"] == "outcome_uncertain":
                    _transition(db, rid, "outcome_uncertain", "reconciliation_required", "operator_review", reviewer)
            self._finish(plan, reviewer)
        return self.status(rid)


class Simulation(ExecutionLedger):
    """Phase 2.3 model with unsigned fixture approvals."""

    def __init__(self, ledger, approvals, bundle_for, engine, observe, review_authority):
        self.ledger = ledger
        self.approvals = approvals
        self.bundle_for = bundle_for
        self.engine = engine
        self.observe = observe
        self.review_authority = review_authority

    def _authorization(self, db, request):
        self._ledger_policy(db, request)
        rid = request["request_id"]
        require(admission.read_approval(self.approvals, rid) == request, "not_authorized")
        require(request["issued_at"] <= int(time.time()) < request["expires_at"], "approval_inactive")
        bundle = self.bundle_for(rid)
        require(isinstance(bundle, Bundle) and admission.matches(bundle.contract_digest, admission.DIGEST)
                and isinstance(bundle.baseline, tuple) and len(bundle.baseline) == 2, "invalid_bundle")
        admission.match_manifest_bytes(json.dumps(request).encode(), bundle.manifest)
        for svc, ref in zip(SERVICES, bundle.baseline):
            require(admission.matches(ref, r"ghcr\.io/azuneko1110/mortis-ai-" + svc + "@" + admission.DIGEST),
                    "invalid_bundle")
        digest = admission.fingerprint({"version": 1, "request": admission.fingerprint(request),
                                        "baseline": bundle.baseline, "contract": bundle.contract_digest})
        return bundle, digest

    @contextmanager
    def _gate(self, request, phase):
        with self._transaction() as db:
            yield db, lambda: self._authorization(db, request)

    def _invoke(self, plan, request, bundle):
        self.engine.run(plan, lambda: self._activation(plan, request))

    def _activation(self, plan, request):
        with self._transaction() as db:
            require(plan.mode == "apply" and plan.baseline != plan.desired, "invalid_activation")
            _, digest = self._authorization(db, request)
            require(digest == plan.bundle_digest, "conflicting_identity")
            seen = self._observation(plan.journal_id)
            require(seen is not None and seen.configured == seen.running == plan.baseline
                    and seen.instance_ids == plan.initial_ids and seen.healthy is True and seen.clean is True
                    and isinstance(seen.journal, dict) and seen.journal.get("identity") == plan.journal_identity()
                    and seen.journal.get("phase") == "applying", "activation_evidence_unavailable")
            _transition(db, plan.request_id, "started", "activation_intent", "before_config_change")
