"""Local approval records for one rehearsal target. No transport or execution interface."""
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import pwd
import re
import sqlite3
import stat
import subprocess
import sys
import tempfile
import time

from . import rehearsal_request as admission
from .rehearsal_request import Refusal, require


CONFIG = Path("/etc/mortis-rehearsal-approval")
STORE = Path("/var/lib/mortis-rehearsal-approval")
NAMESPACE = "mortis-rehearsal-approval-v1"
PRINCIPAL = "rehearsal-operator"
LIMIT = 96 * 1024
SIGNATURE_LIMIT = 2048


def encode(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("ascii")


def object_from(raw):
    require(isinstance(raw, bytes) and 0 < len(raw) <= LIMIT, "invalid_document")
    try:
        obj = json.loads(raw.decode("utf-8"), object_pairs_hook=admission.unique_keys)
    except (ValueError, RecursionError):
        raise Refusal("invalid_document") from None
    require(isinstance(obj, dict), "invalid_document")
    return obj


def valid_number(n):
    return type(n) is int and 0 < n < 2**63


def validate_policy(policy):
    require(isinstance(policy, dict) and set(policy) == {
        "target", "repository_id", "verifier_sha", "contract_digest", "baseline"}, "invalid_policy")
    require(admission.matches(policy["target"], r"rehearsal-[0-9a-f]{32}")
            and valid_number(policy["repository_id"])
            and admission.matches(policy["verifier_sha"], r"[0-9a-f]{40}")
            and admission.matches(policy["contract_digest"], admission.DIGEST), "invalid_policy")
    pair = policy["baseline"]
    require(isinstance(pair, dict) and set(pair) == {"frontend", "backend"}, "invalid_policy")
    for service, ref in pair.items():
        require(admission.matches(ref, r"ghcr\.io/azuneko1110/mortis-ai-" + service + "@" + admission.DIGEST),
                "invalid_policy")


def validate_decision(raw, policy, now):
    validate_policy(policy)
    return _validate_decision(raw, policy, now, NAMESPACE)


def _validate_decision(raw, policy, now, namespace):
    decision = object_from(raw)
    require(set(decision) == {"format", "policy", "request", "manifest", "ci",
                              "verification_artifact", "artifact_expires_at"}
            and decision["format"] == namespace, "invalid_decision")
    require(encode(decision["policy"]) == encode(policy), "policy_mismatch")
    req_raw = encode(decision["request"])
    req = admission.parse(req_raw)
    require(req["target"] == policy["target"] and req["verifier_sha"] == policy["verifier_sha"], "policy_mismatch")
    require(valid_number(decision["artifact_expires_at"])
            and req["expires_at"] <= decision["artifact_expires_at"], "invalid_expiry")
    require(req["issued_at"] <= now < req["expires_at"], "approval_inactive")
    artifact = decision["verification_artifact"]
    require(isinstance(artifact, dict) and set(artifact) == {"id", "digest"} and valid_number(artifact["id"])
            and admission.matches(artifact["digest"], admission.DIGEST), "invalid_verifier_artifact")
    ci = decision["ci"]
    require(isinstance(ci, dict) and set(ci) == {"ci.yaml", "backend-ci.yaml"}, "invalid_ci")
    for run in ci.values():
        require(isinstance(run, list) and len(run) == 2 and all(valid_number(i) for i in run), "invalid_ci")
    require(isinstance(decision["manifest"], str), "invalid_manifest")
    admission.match_manifest_bytes(req_raw, decision["manifest"].encode("utf-8"))
    return req


def read_file(path, limit, *, owner=None, mode=None):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and 0 < info.st_size <= limit,
                "unsafe_file")
        if owner is not None:
            require(info.st_uid == owner and stat.S_IMODE(info.st_mode) == mode, "unsafe_file")
        data = stream.read(limit + 1)
        require(len(data) == info.st_size, "unsafe_file")
        return data


def check_directory(path, owner, mode):
    info = path.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == owner and stat.S_IMODE(info.st_mode) == mode,
            "unsafe_directory")
    for parent in path.parents:
        info = parent.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022, "unsafe_directory")


def check_instance(target):
    # Reuse the root-provisioned 2.4A marker and unique hostname.
    host = "m24a-" + target[len("rehearsal-"):][:12]
    require(os.uname().nodename.split(".")[0] == host, "wrong_host")
    lab = Path("/var/lib") / host
    check_directory(lab, 0, 0o755)
    require(read_file(lab / "target", 128, owner=0, mode=0o444) == (target + "\n").encode(), "wrong_target")


def verify_signature(raw, signature, signers, *, principal=PRINCIPAL, namespace=NAMESPACE):
    require(isinstance(signature, bytes) and 0 < len(signature) <= SIGNATURE_LIMIT, "invalid_signature")
    with tempfile.NamedTemporaryFile() as temp:
        temp.write(signature)
        temp.flush()
        result = subprocess.run(
            ["/usr/bin/ssh-keygen", "-Y", "verify", "-f", str(signers), "-I", principal,
             "-n", namespace, "-s", temp.name], input=raw, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"}, timeout=5)
    require(result.returncode == 0, "invalid_signature")


def initialize(path, target):
    """Provision once, as the approval owner, in a pre-provisioned private directory."""
    _initialize(path, target, application_id=0)


def _initialize(path, target, application_id):
    require(admission.matches(target, r"rehearsal-[a-f0-9]{32}"), "invalid_policy")
    os.close(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600))
    with closing(admission.open_ledger(path)) as db, db:
        db.execute("PRAGMA synchronous=EXTRA")
        db.execute("BEGIN IMMEDIATE")
        db.execute(f"PRAGMA application_id={int(application_id)}")
        db.execute("CREATE TABLE instance(target TEXT PRIMARY KEY)")
        db.execute("INSERT INTO instance VALUES(?)", (target,))
        db.execute("CREATE TABLE approvals(id TEXT PRIMARY KEY, decision BLOB NOT NULL, signature BLOB NOT NULL,"
                   " published_at INTEGER NOT NULL, publisher_uid INTEGER NOT NULL)")
        db.execute("CREATE TABLE revocations(id TEXT PRIMARY KEY, revoked_at INTEGER NOT NULL, operator_uid INTEGER NOT NULL)")
    directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def operate(path, policy, signers, action, *, raw=b"", signature=b"", rid=None):
    """Serialize publication and revocation. Check is a read-only, point-in-time decision."""
    validate_policy(policy)
    return _operate(path, policy, signers, action, raw=raw, signature=signature, rid=rid,
                    validate=validate_decision, principal=PRINCIPAL, namespace=NAMESPACE, application_id=0)


def _operate(path, policy, signers, action, *, validate, principal, namespace, application_id,
             raw=b"", signature=b"", rid=None):
    require(action in ("publish", "revoke", "check"), "unknown_action")
    if action == "publish":
        verify_signature(raw, signature, signers, principal=principal, namespace=namespace)
        rid = validate(raw, policy, int(time.time()))["request_id"]
    elif action == "check":
        presented = admission.parse(raw)
        rid = presented["request_id"]
    require(admission.matches(rid, r"[a-f0-9]{32}"), "invalid_request_id")
    with closing(admission.open_ledger(path, readonly=action == "check")) as db, db:
        require(db.execute("PRAGMA journal_mode").fetchone() == ("delete",), "unsafe_journal")
        if action == "check":
            db.execute("PRAGMA query_only=ON")
            db.execute("BEGIN")
        else:
            db.execute("PRAGMA synchronous=EXTRA")
            db.execute("BEGIN IMMEDIATE")
        require(db.execute("PRAGMA application_id").fetchone() == (application_id,), "wrong_store")
        require(db.execute("SELECT target FROM instance").fetchall() == [(policy["target"],)], "wrong_target")
        revoked = db.execute("SELECT revoked_at FROM revocations WHERE id=?", (rid,)).fetchone()
        now = int(time.time())
        result = {"request_id": rid, "target": policy["target"]}
        if action == "revoke":
            if revoked is None:
                db.execute("INSERT INTO revocations VALUES(?,?,?)", (rid, now, os.geteuid()))
            return dict(result, status="revoked", at=revoked[0] if revoked else now)
        require(revoked is None, "approval_revoked")
        if action == "publish":
            validate(raw, policy, now)
            require(db.execute("SELECT 1 FROM approvals WHERE id=?", (rid,)).fetchone() is None, "id_already_used")
            db.execute("INSERT INTO approvals VALUES(?,?,?,?,?)", (rid, raw, signature, now, os.geteuid()))
            status = "published"
        else:
            row = db.execute("SELECT decision,signature,published_at FROM approvals WHERE id=?", (rid,)).fetchone()
            require(row is not None, "unknown_approval")
            raw, signature, now = row
            verify_signature(raw, signature, signers, principal=principal, namespace=namespace)
            authorized = validate(raw, policy, int(time.time()))
            require(authorized == presented, "request_mismatch")
            status = "matched"
        return dict(result, status=status, published_at=now, signer=principal,
                    decision_sha256=hashlib.sha256(raw).hexdigest())


def main(args):
    try:
        uid = pwd.getpwnam("m24approve").pw_uid
        require(os.getuid() == os.geteuid() == uid and uid != 0 and
                uid not in (pwd.getpwnam("m24wire").pw_uid, pwd.getpwnam("m24work").pw_uid), "wrong_identity")
        check_directory(CONFIG, 0, 0o755)
        check_directory(STORE, uid, 0o700)
        policy = object_from(read_file(CONFIG / "policy.json", LIMIT, owner=0, mode=0o444))
        validate_policy(policy)
        check_instance(policy["target"])
        path = STORE / "approvals.sqlite"
        signers = CONFIG / "allowed_signers"
        if args == ["init"]:
            initialize(path, policy["target"])
            result = {"status": "initialized", "target": policy["target"]}
        elif len(args) == 2 and args[0] == "revoke":
            result = operate(path, policy, signers, "revoke", rid=args[1])
        else:
            pinned = read_file(signers, 4096, owner=0, mode=0o444)
            require(re.fullmatch(rb"rehearsal-operator ssh-ed25519 [A-Za-z0-9+/]{68}\n?", pinned),
                    "invalid_signer_policy")
            if args == ["check"]:
                result = operate(path, policy, signers, "check", raw=sys.stdin.buffer.read(admission.LIMIT + 1))
            elif len(args) == 3 and args[0] == "publish":
                result = operate(path, policy, signers, "publish", raw=read_file(args[1], LIMIT),
                                 signature=read_file(args[2], SIGNATURE_LIMIT))
            else:
                raise Refusal("invalid_arguments")
        print(json.dumps(result, sort_keys=True))
        return 0
    except Refusal as error:
        print(json.dumps({"status": "refused", "reason": str(error)}))
    except Exception:
        # OS, SQLite, decoder and subprocess exceptions may include private inputs.
        print('{"status":"refused","reason":"approval_unavailable"}')
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
