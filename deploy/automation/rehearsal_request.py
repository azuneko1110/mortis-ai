"""Offline admission rehearsal. There is no listener, command runner or work queue."""
from contextlib import closing
import hashlib
import json
import os
import re
import sqlite3
import stat
import time


LIMIT = 4096
MAX_APPROVAL_SECONDS = 3600
FIELDS = {
    "version", "target", "request_id", "scope", "mode", "issued_at", "expires_at",
    "publisher_run_id", "publisher_attempt", "commit", "artifact_id", "archive_digest",
    "manifest_digest", "frontend_image", "backend_image", "verifier_run_id",
    "verifier_attempt", "verifier_sha",
}
DIGEST = r"sha256:[0-9a-f]{64}"


class Refusal(Exception):
    """Only local, fixed codes can reach the caller."""


def require(condition, code):
    if not condition:
        raise Refusal(code)


def matches(value, pattern):
    return isinstance(value, str) and re.fullmatch(pattern, value) is not None


def unique_keys(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "invalid_request")
        result[key] = value
    return result


def parse(raw):
    require(isinstance(raw, bytes) and 0 < len(raw) <= LIMIT, "invalid_request")
    try:
        obj = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_keys)
    except (ValueError, RecursionError):
        raise Refusal("invalid_request") from None
    require(isinstance(obj, dict) and set(obj) == FIELDS, "invalid_request")
    require(type(obj["version"]) is int and obj["version"] == 1, "invalid_request")
    require(matches(obj["target"], r"rehearsal-[0-9a-f]{32}")
            and matches(obj["request_id"], r"[0-9a-f]{32}"), "invalid_request")
    require(obj["scope"] in ("frontend", "backend", "full")
            and obj["mode"] in ("preflight", "apply"), "invalid_request")
    for name in ("publisher_run_id", "publisher_attempt", "artifact_id", "verifier_run_id",
                 "verifier_attempt", "issued_at", "expires_at"):
        require(type(obj[name]) is int and 0 < obj[name] <= 2**63 - 1, "invalid_request")
    require(0 < obj["expires_at"] - obj["issued_at"] <= MAX_APPROVAL_SECONDS, "invalid_request")
    for name in ("commit", "verifier_sha"):
        require(matches(obj[name], r"[0-9a-f]{40}"), "invalid_request")
    for name in ("archive_digest", "manifest_digest"):
        require(matches(obj[name], DIGEST), "invalid_request")
    for svc in ("frontend", "backend"):
        require(matches(obj[svc + "_image"], r"ghcr\.io/azuneko1110/mortis-ai-" + svc + "@" + DIGEST),
                "invalid_request")
    return obj


def fingerprint(request):
    canonical = json.dumps(request, sort_keys=True, separators=(",", ":")).encode("ascii")
    return hashlib.sha256(canonical).hexdigest()


def match_manifest_bytes(approval_bytes, manifest_bytes):
    """Offline integrity check against an independently acquired approval. Grants no authority."""
    approval = parse(approval_bytes)
    require(isinstance(manifest_bytes, bytes) and 0 < len(manifest_bytes) <= 32768, "invalid_manifest")
    digest = "sha256:" + hashlib.sha256(manifest_bytes).hexdigest()
    require(digest == approval["manifest_digest"], "manifest_digest_mismatch")
    try:
        manifest = json.loads(manifest_bytes.decode("utf-8"), object_pairs_hook=unique_keys)
    except (ValueError, RecursionError, Refusal):
        raise Refusal("invalid_manifest") from None
    expected = {
        "run": (f"https://github.com/azuneko1110/mortis-ai/actions/runs/{approval['publisher_run_id']}"
                f"/attempts/{approval['publisher_attempt']}"),
        "commit": approval["commit"],
        "images": {"FRONTEND": approval["frontend_image"], "BACKEND": approval["backend_image"]},
    }
    require(manifest == expected, "manifest_identity_mismatch")
    return manifest_bytes


def read_approval(directory, request_id):
    # The embedding process selects the directory beneath administrator-controlled parents.
    try:
        directory_fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            parent = os.fstat(directory_fd)
            require(parent.st_uid in (0, os.geteuid()) and not parent.st_mode & 0o022, "not_authorized")
            fd = os.open(request_id + ".json", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
                         dir_fd=directory_fd)
            with os.fdopen(fd, "rb") as stream:
                info = os.fstat(stream.fileno())
                require(stat.S_ISREG(info.st_mode) and info.st_uid == parent.st_uid and info.st_nlink == 1
                        and not info.st_mode & 0o022 and info.st_size <= LIMIT, "not_authorized")
                return parse(stream.read(LIMIT + 1))
        finally:
            os.close(directory_fd)
    except (OSError, Refusal):
        raise Refusal("not_authorized") from None


def open_ledger(path, *, readonly=False):
    # mode=rw fails closed if a ledger disappears. Normal submissions cannot initialize one.
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o600
            and info.st_uid == os.geteuid() and info.st_nlink == 1, "ledger_unavailable")
    mode = "ro" if readonly else "rw"
    return sqlite3.connect(path.absolute().as_uri() + "?mode=" + mode, uri=True, timeout=2)


def initialize_ledger(path, target):
    """Local fixture provisioning only. Requires a new file in a trusted private directory."""
    require(matches(target, r"rehearsal-[0-9a-f]{32}"), "invalid_target")
    os.close(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
    with closing(open_ledger(path)) as db, db:
        db.execute("CREATE TABLE policy (id INTEGER PRIMARY KEY CHECK(id=1), target TEXT NOT NULL,"
                   " review_required INTEGER NOT NULL CHECK(review_required IN (0,1)))")
        db.execute("CREATE TABLE receipts (request_id TEXT PRIMARY KEY NOT NULL, fingerprint TEXT NOT NULL,"
                   " recorded_at INTEGER NOT NULL)")
        db.execute("INSERT INTO policy VALUES (1, ?, 0)", (target,))


def submit(raw, *, approvals, ledger):
    """Return allowlisted receipt fields. Paths are local policy inputs, never request fields."""
    try:
        request = parse(raw)
        request_id = request["request_id"]
        digest = fingerprint(request)
        with closing(open_ledger(ledger)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            policy = db.execute("SELECT target, review_required FROM policy WHERE id=1").fetchone()
            require(policy is not None, "ledger_unavailable")
            require(request["target"] == policy[0], "not_authorized")
            require(policy[1] == 0, "operator_review_required")
            approved = read_approval(approvals, request_id)
            require(approved == request, "not_authorized")
            row = db.execute("SELECT fingerprint, recorded_at FROM receipts WHERE request_id=?",
                             (request_id,)).fetchone()
            if row is None:
                now = int(time.time())
                require(request["issued_at"] <= now < request["expires_at"], "approval_inactive")
                db.execute("INSERT INTO receipts VALUES (?,?,?)", (request_id, digest, now))
                recorded_at = now
            else:
                recorded_at = row[1]
                if (row[0] != digest or type(recorded_at) is not int
                        or not request["issued_at"] <= recorded_at < request["expires_at"]):
                    # The trusted approval and durable history disagree. Commit the hold before replying.
                    db.execute("UPDATE policy SET review_required=1 WHERE id=1")
                    return {"status": "refused", "reason": "operator_review_required"}
        # Returning only after commit makes a lost reply safe to repeat.
        return {"status": "recorded_offline", "request_id": request_id, "recorded_at": recorded_at}
    except Refusal as error:
        return {"status": "refused", "reason": str(error)}
    except (sqlite3.Error, OSError):
        return {"status": "refused", "reason": "ledger_unavailable"}
