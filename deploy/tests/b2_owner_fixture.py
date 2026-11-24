"""Single-exchange subprocess for synthetic tests only. All setup arguments come from the parent harness."""
import os
from pathlib import Path
import signal
import socket
import sys
from unittest.mock import patch

from deploy.automation import b2_coordination as b2


def run():
    root = Path(sys.argv[1])
    fault = sys.argv[2]
    role_uid = int(sys.argv[3])
    b2.require(os.getuid() == os.geteuid() == role_uid, "wrong_identity")
    config = root / "config"
    def current():
        return b2.approval.object_from((config / "policy.json").read_bytes()), (config / "observation.json").read_bytes()
    policy, _ = current()
    owner = b2.ApprovalOwner(root / "b2-owner" / "approvals.sqlite", policy["target"], config / "allowed_signers",
                             current, None, tuple(map(int, sys.argv[7:9])), role_uids=(996, 999))  # cannot publish or revoke through this transport
    if role_uid != int(sys.argv[4]):
        try:
            fd = os.open(root / "b2-worker" / "ledger.sqlite", os.O_RDONLY)
        except PermissionError:
            pass
        else:
            os.close(fd)
            raise RuntimeError("owner can access executor ledger")

    with socket.socket(fileno=int(sys.argv[5])) as sock:
        send = b2.Channel.send
        def inject(channel, obj):
            if (fault == "after_read" and "binding" in obj) or (fault == "lost_ack" and "accepted" in obj):
                os.kill(os.getpid(), signal.SIGKILL)
            send(channel, obj)
            if fault == "while_waiting" and "sequence" in obj:
                os.kill(os.getpid(), signal.SIGKILL)
        with patch.object(b2, "authenticate_peer"), patch.object(b2.Channel, "send", inject), patch.object(b2.time, "time", return_value=int(sys.argv[6])):
            try:
                owner.serve_once(sock)
            except (b2.Refusal, OSError):
                pass  # close the private stream; do not send internal exceptions


if __name__ == "__main__":
    run()
