"""Two-request supplement to the B2 Linux probe. Synthetic test operations only."""
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

from deploy.automation import b2_coordination as b2

BASE = Path("/var/lib/mortis-rehearsal-b221-fixture")
CASE = "target-hold"
ACTIONS = ("seed", "init-ledger", "owner-a", "worker-a", "recover-a", "owner-b", "worker-b", "audit", "owner-audit")


def requests(raw_a, raw_b):
    a, b = (b2.admission.parse(b2.approval.encode(b2.approval.object_from(raw)["request"]))
            for raw in (raw_a, raw_b))
    b2.require(a["request_id"] != b["request_id"] and b2.admission.fingerprint(a) != b2.admission.fingerprint(b)
               and dict(a, request_id=b["request_id"]) == b, "incompatible_fixture_pair")
    return a, b


def endpoints(action):
    if action in ("owner-a", "worker-a"):
        return ("prepare-a", "prepare-b", "claim-a")
    if action in ("owner-b", "worker-b"):
        return ("claim-b",)
    return ()


def owner_step(action, owner, decisions, accept):
    if action == "owner-a":
        for raw, signature in decisions.values():
            owner.mutate("publish", raw=raw, signature=signature)
    if action == "owner-audit":
        b2.require(b2.file_identity(owner.store) == owner.store_pin, "store_replaced")
        with b2.ledger._transaction(owner.store, readonly=True, application_id=b2.STORE_ID) as db:
            changes = [tuple(row) for row in db.execute("SELECT seq,action,request_id FROM changes ORDER BY seq")]
            expected = [(i, "publish", rid) for i, rid in enumerate(decisions, 1)]
            b2.require(changes == expected and db.execute("SELECT count(*) FROM revocations").fetchone()[0] == 0,
                       "unexpected_approval_history")
        print(json.dumps(changes))
        return
    for label in endpoints(action):
        with accept(label) as conn:
            try:
                owner.serve_once(conn)
            except b2.Refusal as exc:
                # B aborts its ledger transaction after READY. It owes no post-commit ACK.
                if label != "claim-b" or str(exc) != "helper_disconnected":
                    raise
            else:
                b2.require(label != "claim-b", "unexpected_claim_confirmation")


def snapshot(worker, a, b):
    """Check the recovered fixture without acquiring a write transaction."""
    rid_a, rid_b = a["request_id"], b["request_id"]
    with worker._transaction(readonly=True) as db:
        db.execute("BEGIN")
        def rows(sql):
            return [tuple(row) for row in db.execute(sql)]
        b2.require(rows("SELECT target,review_required FROM policy") == [(a["target"], 0)], "unexpected_policy")
        status = [b2.ledger._status_fields(b2.ledger._get_row(db, rid)) for rid in (rid_a, rid_b)]
        for row, request, state in zip(status, (a, b), ("outcome_uncertain", "approved")):
            b2.require(row["target"] == request["target"] and row["fingerprint"] == b2.admission.fingerprint(request)
                       and row["state"] == state, "unexpected_execution")
        b2.require(rows("SELECT count(*) FROM executions") == [(2,)] and rows("SELECT count(*) FROM receipts") == [(0,)],
                   "unexpected_receipt_or_execution")
        events = rows("SELECT request_id,state,reason FROM execution_events ORDER BY sequence")
        b2.require(events == [(rid_a, "approved", "bundle_matched"), (rid_b, "approved", "bundle_matched"),
                              (rid_a, "started", "before_fake_engine"),
                              (rid_a, "outcome_uncertain", "interrupted_execution")], "unexpected_events")
        phases = rows("SELECT request_id,phase,confirmed FROM authorizations ORDER BY rowid")
        b2.require(phases == [(rid_a, "prepare", 1), (rid_b, "prepare", 1), (rid_a, "claim", 1)],
                   "unexpected_authorizations")
        ddl = ("CREATE UNIQUE INDEX one_active_per_target ON executions(target) WHERE state IN "
               "('started','activation_intent','outcome_uncertain','reconciliation_required')")
        b2.require(rows("SELECT sql FROM sqlite_master WHERE type='index' AND name='one_active_per_target'") == [(ddl,)]
                   and rows("PRAGMA integrity_check") == [("ok",)], "invalid_active_index")
    return {"executions": status, "events": events, "authorizations": phases, "review_required": 0,
            "admission_receipts": 0, "active_index": "one_active_per_target"}


def claim_b(worker, b):
    rid = b["request_id"]
    # The slot check precedes executor-side bundle validation during claim. Independently
    # rule out stale fixture evidence before attempting the ordinary, unmodified run().
    raw, sig = worker.decision_for(rid)
    bundle, digest = worker._verify_copy(raw, sig, b)
    with worker._transaction(readonly=True) as db:
        row = b2.ledger._get_row(db, rid)
        seen = worker._observation(row["journal_id"])
        b2.require(row["bundle_digest"] == digest and seen and seen.configured == seen.running == bundle.baseline
                   and seen.instance_ids[:2] == bundle.app_ids and seen.healthy and seen.clean and seen.journal is None,
                   "invalid_b_start")
    # ExecutionLedger catches engine exceptions. Count calls independently of the return path.
    sentinel = Mock(side_effect=AssertionError("B reached the engine"))
    worker.engine = SimpleNamespace(simulate=sentinel)
    try:
        worker.run(b2.approval.encode(b))
    except b2.Refusal as exc:
        if str(exc) != "target_blocked":
            raise
    else:
        raise b2.Refusal("target_hold_missing")
    sentinel.assert_not_called()
    return {"request_id": rid, "refusal": "target_blocked", "engine_calls": sentinel.call_count}


def worker_step(action, worker, a, b):
    rid = a["request_id"]
    if action == "worker-a":
        prepared = [worker.prepare(b2.approval.encode(req)) for req in (a, b)]
        print(json.dumps(prepared, sort_keys=True), flush=True)  # capture journal IDs before SIGKILL
        worker.run(b2.approval.encode(a))  # fixture_driver's existing kill-claim checkpoint
        raise b2.Refusal("expected_sigkill")
    if action == "recover-a":
        b2.require(worker.status(rid)["state"] == "started", "unexpected_prior_state")
        worker.recover(rid)
    before = snapshot(worker, a, b)
    if action == "worker-b":
        result = claim_b(worker, b)
        b2.require(snapshot(worker, a, b) == before, "hold_changed")
        print(json.dumps(result, sort_keys=True))
    else:
        print(json.dumps(before, sort_keys=True))
