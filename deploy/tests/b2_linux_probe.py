"""Opt-in, two-UID Linux fixture. No root launcher, engine, server installation or network client."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import pwd
import signal
import socket
import sys
import time
from types import SimpleNamespace
from unittest.mock import patch

from deploy.automation import b1_boundary as b1
from deploy.automation import b2_coordination as b2
from deploy.tests import b2_hold_probe as hold

BASE = Path("/var/lib/mortis-rehearsal-b2-fixture")
CASES = ("claim-first", "revoke-first", "revoke-activation", "kill-claim", "lost-ack", "kill-helper")
OWNER, WORKER = "m24execapprove", "m24b1exec"


def export(*, supplemental=False):
    # Run only in an empty local directory as a non-root developer.
    from deploy.tests.test_rehearsal_execute import IntegratedFixture, operator
    b2.require(os.geteuid() != 0 and not any(Path.cwd().iterdir()), "fresh_directory_required")
    for case in ((hold.CASE,) if supplemental else CASES):
        folder = Path(case)
        folder.mkdir()
        export_case(folder, IntegratedFixture, operator)


def export_case(folder, fixture_type, operator):
    fixture = fixture_type()
    fixture.marker = "rehearsal-" + os.urandom(16).hex()
    try:
        fixture.setUp()
        with patch.object(operator.collector.secrets, "token_hex", return_value=os.urandom(16).hex()):
            raw = fixture.collect()
        material = {"decision": raw, "signature": operator.sign(fixture.key, raw, b2.execution.NAMESPACE),
                    "allowed_signers": (fixture.root / "config/allowed_signers").read_bytes(),
                    "policy": b2.approval.encode(fixture.policy), "observation": fixture.observed,
                    "manifest": operator.fixtures.encode(fixture.manifest)}
        if folder.name == hold.CASE:
            with patch.object(operator.collector.secrets, "token_hex", return_value=os.urandom(16).hex()):
                second = fixture.collect()
            material["decision-b"] = second
            material["signature-b"] = operator.sign(fixture.key, second, b2.execution.NAMESPACE)
            hold.requests(raw, second)
        for name, data in material.items():
            with (folder / name).open("xb") as output:
                output.write(data)
    finally:
        fixture.doCleanups()


def wait_for(predicate):
    end = time.monotonic() + 8
    while not predicate():
        b2.require(time.monotonic() < end, "drill_timeout")
        time.sleep(0.02)


def drill(action, case):
    supplemental = case == hold.CASE
    if supplemental:
        b2.require(action in hold.ACTIONS, "invalid_drill")
    else:
        b2.require(case in CASES and action in ("seed", "init-ledger", "owner", "worker", "recover"), "invalid_drill")
    is_owner = action in ("owner", "seed", "owner-a", "owner-b", "owner-audit")
    role, peer = (OWNER, WORKER) if is_owner else (WORKER, OWNER)
    b1.local_target(role)  # enforce real host, marker, account, primary group and locked shell
    b2.require(set(os.environ) <= {"PATH", "LANG", "LC_CTYPE"} and os.environ.get("PATH") == "/usr/bin:/bin",
               "unexpected_environment")
    base = hold.BASE if supplemental else BASE
    folder = base / case
    public = base / "public" / case
    b2.approval.check_directory(public, 0, 0o755)
    def read(name):
        return b2.approval.read_file(public / name, b2.approval.LIMIT, owner=0, mode=0o444)
    raw, sig, manifest = read("decision"), read("signature"), read("manifest")
    read("allowed_signers")
    signers = public / "allowed_signers"
    policy, observed = b2.approval.object_from(read("policy")), read("observation")
    req = b2.approval.object_from(raw)["request"]
    rid, target = req["request_id"], policy["target"]
    wire = b2.approval.encode(req)
    peer_uid = pwd.getpwnam(peer).pw_uid
    # A socketpair made by this same UID must fail the actual kernel peer test.
    first, second = socket.socketpair()
    with first, second:
        try:
            b2.authenticate_peer(first, os.getuid(), peer_uid)
        except b2.Refusal as exc:
            b2.require(str(exc) == "wrong_peer", "unexpected_peer_failure")
        else:
            raise b2.Refusal("unauthenticated_peer")
    store = folder / "owner" / "approvals.sqlite"
    db = folder / "worker" / "ledger.sqlite"
    other = db if is_owner else store
    for access in (os.O_RDONLY, os.O_WRONLY):
        try:
            fd = os.open(other, access | os.O_NOFOLLOW)
        except PermissionError:
            continue  # require EACCES even when the other file has not yet been created
        os.close(fd)
        raise b2.Refusal("cross_uid_access")
    if action == "seed":
        b2.initialize_store(store, target)
        return
    if action == "init-ledger":
        b2.initialize_ledger(db, target)
        return
    b2.approval.check_directory(folder, 0, 0o755)
    pins = b2.approval.object_from(b2.approval.read_file(folder / "inodes.json", 512, owner=0, mode=0o444))
    gates = folder / "gate"
    b2.approval.check_directory(gates, 0, 0o750)
    anchor = os.open(gates, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        order = b2.OrderingLock(anchor, tuple(pins["gate"]), 0)
        ipc = folder / "ipc"
        b2.approval.check_directory(ipc, pwd.getpwnam(OWNER).pw_uid, 0o2710)
        decisions = {rid: (raw, sig)}
        if supplemental:
            raw_b, sig_b = read("decision-b"), read("signature-b")
            a, b = hold.requests(raw, raw_b)
            decisions[b["request_id"]] = (raw_b, sig_b)
            phases = hold.endpoints(action)
        else:
            phases = ["prepare", "claim"]
            if case not in ("revoke-first", "kill-claim"):
                phases.append("activation")
            if case in ("revoke-activation", "lost-ack", "kill-helper"):
                phases.append("finish")
        if is_owner:
            owner = b2.ApprovalOwner(store, target, signers, lambda: (policy, observed), order, tuple(pins["owner"]),
                                     role_uids=(os.getuid(), peer_uid))
            if supplemental:
                hold.owner_step(action, owner, decisions, lambda label: accept_one(ipc, label))
            else:
                serve_schedule(owner, phases, ipc, case, raw, sig, rid)
        else:
            checkpoint = "kill-claim" if supplemental else case
            evidence, observe, fake_engine = fixture_driver(db, ipc, checkpoint, policy, observed, manifest)
            worker = b2.FixtureCoordinator(db, order, connector(phases, ipc), decisions.__getitem__, signers,
                                           evidence, observe, fake_engine, lambda _: None, tuple(pins["worker"]),
                                           role_uids=(os.getuid(), peer_uid))
            if supplemental:
                if action == "worker-a":
                    wait_for(lambda: (ipc / "prepare-a.ready").exists())  # owner has published both decisions
                hold.worker_step(action, worker, a, b)
            else:
                run_worker(worker, action, case, rid, wire, ipc)
    finally:
        os.close(anchor)


@contextmanager
def accept_one(ipc, label):
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as listener:
        listener.settimeout(12)
        address = ipc / label
        listener.bind(str(address))  # Never unlink or rebind an old endpoint.
        os.chmod(address, 0o660)
        listener.listen(1)
        (ipc / (label + ".ready")).touch(exist_ok=False)
        conn, _ = listener.accept()
        with conn:
            yield conn


def serve_schedule(owner, phases, ipc, case, raw, sig, rid):
    owner.mutate("publish", raw=raw, signature=sig)
    for phase in phases:
        with accept_one(ipc, phase) as conn:
            send = b2.Channel.send
            def send_reply(channel, obj):
                if case == "kill-helper" and phase == "activation" and "accepted" in obj:
                    os.kill(os.getpid(), signal.SIGKILL)  # only this disposable helper
                if case == "lost-ack" and phase == "activation" and "accepted" in obj:
                    raise b2.Refusal("injected_lost_response")
                send(channel, obj)
            try:
                with patch.object(b2.Channel, "send", send_reply):
                    owner.serve_once(conn)
            except b2.Refusal as exc:
                expected = (str(exc) == "approval_revoked" and case.startswith("revoke-")
                            or str(exc) == "injected_lost_response" and case == "lost-ack")
                if not expected:
                    raise
        if (phase == "prepare" and case == "revoke-first"
                or phase == "claim" and case == "revoke-activation"
                or phase == "activation" and case == "claim-first"):
            def revoke():
                try:
                    owner.mutate("revoke", rid=rid)
                    return True
                except b2.Refusal as exc:
                    if str(exc) != "coordination_busy":
                        raise
                    return False
            wait_for(revoke)


def connector(phases, ipc):
    calls = iter(phases)
    @contextmanager
    def connect():
        phase = next(calls)
        wait_for(lambda: (ipc / (phase + ".ready")).exists())
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
            conn.settimeout(5)
            conn.connect(str(ipc / phase))
            yield conn

    return connect


def fixture_driver(db, ipc, case, policy, observed, manifest):
    target = policy["target"]
    apps = b2.approval.object_from(observed)["apps"]
    services = b2.ledger.SERVICES
    start = tuple(policy["baseline"][s] for s in services)
    ids = tuple(apps[s]["container_id"] for s in services) + ("fixture-caddy", "fixture-db")
    def evidence(_):
        current = dict(b2.approval.object_from(observed), observed_at=int(time.time()))
        return b2.a3.Evidence(target, policy, observed, b2.approval.encode(current), manifest)
    def simulate(plan, checkpoints, verified_manifest):
        if case == "kill-claim":
            os.kill(os.getpid(), signal.SIGKILL)
        previous = {s: {"ref": ref, "commit": apps[s]["revision"]} for s, ref in zip(services, start)}
        release = {s: {"ref": ref, "commit": plan.commit} for s, ref in zip(services, plan.candidate)}
        desired = dict(previous, frontend=release["frontend"])
        journal = {"id": plan.journal_id, "execution": plan.journal_identity(), "rollback_of": None,
                   "previous": previous, "release": release, "target": desired, "changed": ["frontend"],
                   "status": "applying"}
        path = db.parent / (plan.journal_id + ".json")
        with path.open("xb") as out:
            out.write(b2.approval.encode(journal))
            out.flush()
            os.fsync(out.fileno())
        parent = os.open(db.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(parent)
        finally:
            os.close(parent)
        if case == "revoke-activation":
            wait_for(lambda: (ipc / "activation.ready").exists())
        checkpoints.verified()
        b2.require(case == "claim-first", "unexpected_cutoff")
        os.kill(os.getpid(), signal.SIGKILL)  # only this fixture child, immediately after durable intent
    def observe(jid):
        path = db.parent / (jid + ".json")
        journal = b2.approval.object_from(path.read_bytes()) if path.exists() else None
        return b2.ledger.Observation(start, start, ids, True, True, journal)

    return evidence, observe, SimpleNamespace(simulate=simulate)


def run_worker(worker, action, case, rid, wire, ipc):
    if action == "recover":
        before = worker.status(rid)["state"]
        expected = {"kill-claim": "started", "claim-first": "activation_intent", "kill-helper": "activation_intent"}.get(case, "outcome_uncertain")
        b2.require(before == expected, "unexpected_prior_state")
        state = worker.recover(rid)
        b2.require(state["state"] == "outcome_uncertain" and worker.run(wire) == state, "hold_missing")
        print(json.dumps(state, sort_keys=True))
    else:
        wait_for(lambda: (ipc / "prepare.ready").exists())
        worker.prepare(wire)
        if case == "revoke-first":
            wait_for(lambda: (ipc / "claim.ready").exists())
            try:
                worker.run(wire)
            except b2.Refusal as exc:
                b2.require(str(exc) == "helper_disconnected", "unexpected_refusal")
                with worker._transaction(readonly=True) as con:
                    b2.require(con.execute("SELECT state FROM executions").fetchone()[0] == "approved", "claimed")
                return
            raise b2.Refusal("revocation_ignored")
        try:
            result = worker.run(wire)
        except b2.Refusal as exc:
            if case != "kill-helper" or str(exc) != "drill_timeout":
                raise
            b2.require(worker.status(rid)["state"] == "activation_intent", "hold_missing")
            return
        b2.require(result["state"] == "outcome_uncertain", "hold_missing")
        with worker._transaction(readonly=True) as con:
            record = con.execute("SELECT confirmed FROM authorizations WHERE phase='activation'").fetchone()
            b2.require((record is None and case == "revoke-activation")
                       or (record is not None and record[0] == 0 and case == "lost-ack"), "unexpected_cutoff")
        print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    if sys.argv[1:] == ["export"]:
        export()
    elif sys.argv[1:] == ["export-hold"]:
        export(supplemental=True)
    else:
        # The published fixture uses a fixed synthetic clock. Never alter the OS clock.
        with patch.object(time, "time", return_value=1893456000):
            drill(*sys.argv[1:])
