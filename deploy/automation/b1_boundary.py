"""Administrator-invoked, read-only B1 acceptance interface. No SSH dispatch or execution verbs."""
import json
import os
from pathlib import Path
import pwd
import re
import sqlite3
from subprocess import TimeoutExpired
import sys

if __name__ == "__main__":
    if not (sys.flags.isolated and sys.flags.no_site):
        sys.exit("isolated_interpreter_required")
    sys.path.insert(0, "/opt/mortis-rehearsal-b1")

from deploy.automation import execution_approval as execution
from deploy.automation import execution_simulation as ledger
from deploy.automation import operator_approval as approval
from deploy.automation import rehearsal_request as admission
from deploy.automation.rehearsal_execute import FIXTURE_LEDGER_ID

EXECUTOR = "m24b1exec"
CONFIG = Path("/etc/mortis-rehearsal-b1")
STATE = Path("/var/lib/mortis-rehearsal-b1")
DATABASE = STATE / "fixture.sqlite"


def local_target(account):
    uid = os.geteuid()
    user = pwd.getpwnam(account)
    admission.require(uid != 0 and os.getuid() == uid == user.pw_uid
                      and os.getgid() == os.getegid() == user.pw_gid and set(os.getgroups()) <= {user.pw_gid}
                      and user.pw_shell == "/usr/sbin/nologin", "wrong_identity")
    for other in (EXECUTOR, "m24execapprove", "m24approve", "m24wire", "m24work"):
        if other != account:
            admission.require(pwd.getpwnam(other).pw_uid != uid, "wrong_identity")
    admission.require(os.uname().sysname == "Linux" and os.uname().nodename == execution.HOST, "wrong_host")
    approval.check_instance(execution.PHYSICAL)
    approval.check_directory(CONFIG, 0, 0o755)
    marker = approval.read_file(CONFIG / "execution-target", 64, owner=0, mode=0o444)
    admission.require(re.fullmatch(rb"rehearsal-[a-f0-9]{32}\n", marker), "wrong_execution_target")
    target = marker[:-1].decode("ascii")
    execution.check_target(target)
    return target


def dispatch(args, stream):
    # The admin supplies env -i; never inherit SSH_ORIGINAL_COMMAND, Python, loader or Docker overrides.
    admission.require(set(os.environ) <= {"PATH", "LANG", "LC_CTYPE"}
                      and os.environ.get("PATH") == "/usr/bin:/bin", "unexpected_environment")
    if args == ["status"]:
        target = local_target(EXECUTOR)
        approval.check_directory(STATE, os.geteuid(), 0o700)
        raw = stream.read(34)
        admission.require(re.fullmatch(rb"[0-9a-f]{32}\n", raw), "invalid_request_id")
        rid = raw[:-1].decode("ascii")
        with ledger._transaction(DATABASE, readonly=True) as db:
            db.execute("BEGIN")
            admission.require(db.execute("PRAGMA application_id").fetchone()[0] == FIXTURE_LEDGER_ID,
                              "wrong_execution_ledger")
            row = db.execute("SELECT target FROM policy WHERE id=1").fetchone()
            admission.require(row is not None and row[0] == target, "wrong_execution_target")
            result = ledger._status_fields(ledger._get_row(db, rid))
            admission.require(result["target"] == target and result["request_id"] == rid
                              and admission.matches(result["fingerprint"], r"[0-9a-f]{64}")
                              and admission.matches(result["journal_id"], r"[0-9a-f]{32}")
                              and result["state"] in ledger.TRANSITIONS, "invalid_status")
            return result
    if args == ["check"]:
        target = local_target("m24execapprove")
        raw = stream.read(admission.LIMIT + 1)
        admission.require(admission.parse(raw)["target"] == target, "wrong_execution_target")
        # Fixed owner-side A2 check revalidates its own marker, policy, signature, expiry and revocation.
        result = execution.record("check", raw=raw)
        return {key: result[key] for key in ("status", "target", "request_id", "decision_sha256")}
    raise admission.Refusal("unsupported_operation")


def main():
    try:
        result = dispatch(sys.argv[1:], sys.stdin.buffer)
    except admission.Refusal as error:
        print(str(error), file=sys.stderr)
        return 1
    except (OSError, KeyError, ValueError, sqlite3.Error, TimeoutExpired):
        print("boundary_unavailable", file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
