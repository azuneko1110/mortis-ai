"""Opt-in B1 synthetic drill. Only its preflight child can receive SIGKILL. No engine bridge."""
import json
import os
import signal
import sys

from deploy.automation import b1_boundary as boundary
from deploy.automation import rehearsal_execute as coordinator
from deploy.automation import rehearsal_request as admission
from deploy.tests.test_rehearsal_execute import IntegratedFixture


class HoldFixture(IntegratedFixture):
    def simulate(self, plan, checkpoints, manifest):
        # This replaces the entire test engine. Never delegate to its planner or publish a journal.
        if os.getpid() == self.parent or plan.mode != "preflight" or self.state() != "started":
            raise RuntimeError("invalid kill checkpoint")
        os.kill(os.getpid(), signal.SIGKILL)

    def interrupt_preflight(self):
        peer = self.issue(mode="preflight", request_id=os.urandom(16).hex())
        primary = self.issue(mode="preflight", request_id=os.urandom(16).hex())
        self.parent = os.getpid()
        child = os.fork()
        if child == 0:
            try:
                signal.alarm(15)
                self.client.run(primary)
            finally:
                os._exit(1)
        _, status = os.waitpid(child, 0)
        self.assertTrue(os.WIFSIGNALED(status) and os.WTERMSIG(status) == signal.SIGKILL)
        self.restart()
        self.assertEqual(self.state(), "started")
        result = self.client.recover(self.rid)
        self.assertEqual(result["state"], "outcome_uncertain")
        with self.assertRaisesRegex(admission.Refusal, "^target_blocked$"):
            self.client.run(peer)
        self.assertEqual(self.phases(), ["approved", "started", "outcome_uncertain"])
        return result


def main():
    admission.require(len(sys.argv) == 1, "unsupported_operation")
    # Check actual OS identity, paths and marker before installing any fixture patches.
    target = boundary.local_target(boundary.EXECUTOR)
    boundary.approval.check_directory(boundary.STATE, os.geteuid(), 0o700)
    admission.require(not any(boundary.STATE.iterdir()), "fresh_directory_required")
    fixture = HoldFixture()
    fixture.marker = target
    try:
        fixture.setUp()
        fixture.db = boundary.DATABASE
        coordinator.initialize(fixture.db, target)  # exclusive creation; no reset on error or rerun
        fixture.restart()
        print(json.dumps(fixture.interrupt_preflight(), sort_keys=True))
    finally:
        fixture.doCleanups()


if __name__ == "__main__":
    main()
