"""Opt-in operator drill. Separate Python invocations share only disposable fixture files."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import signal
import time

from deploy.automation import execution_simulation as sim
from deploy.automation import rehearsal_request as admission
from deploy.tests.test_execution_simulation import BASE, RELEASE, FixtureHost, FakeEngine


PRIMARY, PEER = (f"{i:032x}" for i in (1, 2))
MANIFEST = json.dumps({
    "commit": "a" * 40, "run": "https://github.com/azuneko1110/mortis-ai/actions/runs/73/attempts/2",
    "images": dict(zip(("FRONTEND", "BACKEND"), RELEASE)),
}).encode()
BUNDLE = sim.Bundle(MANIFEST, BASE, "sha256:" + "d" * 64)


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def fixture_request(target, rid):
    now = int(time.time())
    return {"request_id": rid, "version": 1, "target": target, "scope": "full", "mode": "preflight",
            "issued_at": now, "expires_at": now + 3600, "commit": "a" * 40, "publisher_attempt": 2,
            "publisher_run_id": 73, "frontend_image": RELEASE[0], "backend_image": RELEASE[1],
            "artifact_id": 17, "archive_digest": "sha256:" + "b" * 64,
            "manifest_digest": "sha256:" + hashlib.sha256(MANIFEST).hexdigest(),
            "verifier_run_id": 19, "verifier_attempt": 1, "verifier_sha": "c" * 40}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("step", choices=("primary-json", "peer-json", "seed", "status", "kill-self", "recover"))
    parser.add_argument("directory", type=Path)
    parser.add_argument("target", help="must equal the independently provisioned target file")
    args = parser.parse_args()
    require(os.geteuid() != 0, "Run the fixture as its non-root owner.")
    target = args.target
    require(admission.matches(target, r"rehearsal-[a-f0-9]{32}") and
            (args.directory / "target").read_text().strip() == target, "Wrong rehearsal instance.")
    if args.step in ("primary-json", "peer-json"):
        print(json.dumps(fixture_request(target, PRIMARY if args.step == "primary-json" else PEER)))
        return

    state = args.directory / "state"
    approvals = args.directory / "approvals"
    ledger = state / "ledger"
    host = FixtureHost(state)
    def checkpoint(stage):
        require(args.step == "kill-self" and stage == "entered", "Unexpected fake-engine call.")
        require(client.status(PRIMARY)["state"] == "started", "Missing committed start.")
        print("SIGKILL only this preflight fixture process", os.getpid(), target, flush=True)
        os.kill(os.getpid(), signal.SIGKILL)

    client = sim.Simulation(ledger, approvals, lambda rid: BUNDLE, FakeEngine(host, checkpoint),
                            host.observe, lambda plan: None)
    if args.step == "status":
        # Neither approval freshness nor a writer connection is needed to observe history.
        from contextlib import closing
        with closing(admission.open_ledger(ledger, readonly=True)) as db:
            receipt = db.execute("SELECT fingerprint, recorded_at FROM receipts WHERE request_id=?", (PRIMARY,)).fetchone()
        primary = client.status(PRIMARY)
        require(receipt and receipt[0] == primary["fingerprint"] and primary["target"] == target,
                "Receipt/target identity mismatch.")
        print(json.dumps({"receipt_time": receipt[1], "primary": primary, "peer": client.status(PEER)["state"]}))
        return

    primary, peer = ((approvals / (rid + ".json")).read_bytes() for rid in (PRIMARY, PEER))
    if args.step == "seed":
        require(not any(state.iterdir()), "Seed requires a fresh empty state directory.")
        sim.initialize(ledger, target)
        host.initialize()
        for raw in (primary, peer):
            require(admission.submit(raw, approvals=approvals, ledger=ledger)["status"] == "recorded_offline",
                    "Admission refused.")
            require(client.prepare(raw)["state"] == "approved", "Preparation refused.")
    elif args.step == "kill-self":
        require(client.status(PRIMARY)["state"] == "approved" and
                admission.parse(primary)["mode"] == "preflight", "Expected an unstarted preflight.")
        client.run(primary)
        raise SystemExit("Expected SIGKILL checkpoint was never reached.")
    else:
        require(client.status(PRIMARY)["state"] in ("started", "outcome_uncertain"), "Missing orphan.")
        require(client.recover(PRIMARY)["state"] == "outcome_uncertain", "Hold missing.")
        try:
            client.run(peer)
        except sim.Refusal as error:
            require(str(error) == "target_blocked", "Unexpected refusal.")
        else:
            raise SystemExit("Second request escaped hold.")
        require(tuple(json.loads(host.config.read_bytes())) == BASE, "Fixture config changed.")
        print("Orphan held, peer blocked, fixture configuration unchanged.")


if __name__ == "__main__":
    main()
