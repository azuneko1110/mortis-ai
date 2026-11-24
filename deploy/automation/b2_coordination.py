"""Offline two-owner protocol. No listener, installed paths, UID switch, remote command or engine."""
from contextlib import closing, contextmanager
import fcntl
import hashlib
import os
import socket
import sqlite3
import stat
import struct
import time

from . import execution_approval as execution
from . import execution_simulation as ledger
from . import operator_approval as approval
from . import rehearsal_execute as a3
from . import rehearsal_request as admission
from .rehearsal_request import require, Refusal


STORE_ID = 0x42324131  # B2A1 and B2L1 are fresh fixture schemas, never upgrades.
LEDGER_ID = 0x42324C31
PHASES = ("prepare", "claim", "verify", "activation", "finish")
FRAME_LIMIT = 6144
SESSION_SECONDS = 5


class OrderingLock:
    """Trusted setup supplies a pinned directory descriptor and inode, never the request."""
    def __init__(self, directory_fd, inode, owner_uid):
        self.directory_fd = directory_fd
        self.inode = inode  # (st_dev, st_ino) recorded by trusted provisioning
        self.owner_uid = owner_uid

    @contextmanager
    def hold(self, *, writer=False):
        parent = os.fstat(self.directory_fd)
        require(stat.S_ISDIR(parent.st_mode) and parent.st_uid == self.owner_uid
                and not parent.st_mode & 0o022, "unsafe_lock_parent")
        fd = os.open("order.lock", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=self.directory_fd)
        try:
            info = os.fstat(fd)
            require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid == self.owner_uid
                    and stat.S_IMODE(info.st_mode) == 0o444 and (info.st_dev, info.st_ino) == self.inode,
                    "unsafe_order_lock")
            try:
                fcntl.flock(fd, (fcntl.LOCK_EX if writer else fcntl.LOCK_SH) | fcntl.LOCK_NB)
            except BlockingIOError:
                raise Refusal("coordination_busy") from None
            yield
        finally:
            os.close(fd)


def private_parent(path):
    require(path.is_absolute() and ".." not in path.parts, "unsafe_private_directory")
    for ancestor in path.parent.parents:
        parent = ancestor.lstat()
        # Root's sticky scratch directory may contain an exclusively created private fixture tree.
        scratch = (str(ancestor) in ("/tmp", "/private/tmp", "/var/tmp", "/private/var/tmp")
                   and parent.st_uid == 0 and parent.st_mode & stat.S_ISVTX)
        require(stat.S_ISDIR(parent.st_mode) and parent.st_uid in (0, os.geteuid())
                and (not parent.st_mode & 0o022 or scratch), "unsafe_private_ancestor")
    info = path.parent.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.geteuid()
            and stat.S_IMODE(info.st_mode) == 0o700, "unsafe_private_directory")


def file_identity(path):
    private_parent(path)
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid == os.geteuid()
            and stat.S_IMODE(info.st_mode) == 0o600, "unsafe_fixture_store")
    return info.st_dev, info.st_ino


def initialize_store(path, target):
    private_parent(path)
    execution.check_target(target)
    approval._initialize(path, target, STORE_ID)
    with ledger._transaction(path, application_id=STORE_ID) as db:
        db.execute("CREATE TABLE changes(seq INTEGER PRIMARY KEY, action TEXT NOT NULL, request_id TEXT NOT NULL)")
        for table, action in (("approvals", "publish"), ("revocations", "revoke")):
            db.execute(f"""CREATE TRIGGER audit_{action} AFTER INSERT ON {table} BEGIN
                       INSERT INTO changes(action,request_id) VALUES('{action}',NEW.id); END""")


def initialize_ledger(path, target):
    private_parent(path)
    a3.initialize(path, target)
    with ledger._transaction(path, application_id=a3.FIXTURE_LEDGER_ID) as db:
        db.execute(f"PRAGMA application_id={LEDGER_ID}")
        db.execute("""CREATE TABLE authorizations(nonce TEXT PRIMARY KEY, phase TEXT NOT NULL, request_id TEXT NOT NULL,
                   fingerprint TEXT NOT NULL, decision_sha256 TEXT NOT NULL, contract_digest TEXT NOT NULL,
                   approval_sequence INTEGER NOT NULL, confirmed INTEGER NOT NULL DEFAULT 0)""")


def authenticate_peer(sock, local_uid, peer_uid):
    """Linux pathname stream connected after both UID drops. Never authenticate a root-created socketpair this way."""
    require(os.getuid() == os.geteuid() == local_uid and local_uid > 0 and peer_uid > 0
            and local_uid != peer_uid, "wrong_identity")
    require(hasattr(socket, "SO_PEERCRED") and sock.family == socket.AF_UNIX, "unsupported_peer_credentials")
    size = struct.calcsize("3i")
    pid, uid, _ = struct.unpack("3i", sock.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, size))
    require(pid > 0 and uid == peer_uid, "wrong_peer")


class Channel:
    """One private AF_UNIX stream per exchange, fixed total monotonic deadline in each process."""
    def __init__(self, sock):
        require(sock.family == socket.AF_UNIX and sock.getsockopt(socket.SOL_SOCKET, socket.SO_TYPE)
                == socket.SOCK_STREAM, "wrong_transport")
        self.sock = sock
        self.deadline = time.monotonic() + SESSION_SECONDS

    def _timeout(self):
        remaining = self.deadline - time.monotonic()
        require(remaining > 0, "coordination_timeout")
        self.sock.settimeout(remaining)

    def send(self, obj):
        raw = approval.encode(obj)
        require(len(raw) <= FRAME_LIMIT, "invalid_frame")
        self._timeout()
        self.sock.sendall(struct.pack("!I", len(raw)) + raw)

    def _read(self, size):
        data = bytearray()
        while len(data) < size:
            self._timeout()
            part = self.sock.recv(size - len(data))
            require(part, "helper_disconnected")
            data.extend(part)
        return bytes(data)

    def receive(self):
        size, = struct.unpack("!I", self._read(4))
        require(0 < size <= FRAME_LIMIT, "invalid_frame")
        return approval.object_from(self._read(size))


def active(request):
    require(request["issued_at"] <= int(time.time()) < request["expires_at"], "approval_inactive")


class ApprovalOwner:
    """Owner-only fixture API. serve_once exposes no publication or revocation verb."""
    def __init__(self, store, target, signers, policy_observation, order, store_pin, *, role_uids):
        self.store = store
        self.role_uids = role_uids
        self.store_pin = store_pin
        self.target = target
        self.signers = signers
        self.policy_observation = policy_observation
        self.order = order

    def _validate(self, raw, policy, now):
        current, observation = self.policy_observation()
        require(policy == current, "policy_mismatch")
        observed = execution.validate_evidence(current, self.target, observation, now)
        request = approval._validate_decision(raw, current, now, execution.NAMESPACE)
        require(observed <= request["issued_at"] and request["expires_at"] <= observed + admission.MAX_APPROVAL_SECONDS,
                "observation_inactive")
        return request

    def mutate(self, action, *, raw=b"", signature=b"", rid=None):
        require(action in ("publish", "revoke"), "unsupported_operation")
        with self.order.hold(writer=True):
            require(file_identity(self.store) == self.store_pin, "store_replaced")
            policy = self.policy_observation()[0] if action == "publish" else {"target": self.target}
            return approval._operate(self.store, policy, self.signers, action, validate=self._validate,
                                     principal=execution.PRINCIPAL, namespace=execution.NAMESPACE,
                                     application_id=STORE_ID, raw=raw, signature=signature, rid=rid)

    def serve_once(self, sock):
        authenticate_peer(sock, *self.role_uids)
        channel = Channel(sock)
        message = channel.receive()
        require(set(message) == {"phase", "nonce", "request", "decision_sha256", "contract_digest"}
                and message["phase"] in PHASES and admission.matches(message["nonce"], "[a-f0-9]{64}")
                and admission.matches(message["decision_sha256"], "[a-f0-9]{64}"),
                "invalid_exchange")
        request = admission.parse(approval.encode(message["request"]))
        rid = request["request_id"]
        require(request["target"] == self.target, "wrong_target")
        require(message["contract_digest"] == execution.REVIEWED_FILES["contract_digest"][1], "wrong_contract")
        require(file_identity(self.store) == self.store_pin, "store_replaced")
        with closing(admission.open_ledger(self.store, readonly=True)) as db, db:
            db.execute("PRAGMA query_only=ON")
            db.execute("BEGIN")
            require(db.execute("PRAGMA journal_mode").fetchone() == ("delete",)
                    and db.execute("PRAGMA application_id").fetchone() == (STORE_ID,), "wrong_store")
            require(db.execute("SELECT target FROM instance").fetchall() == [(self.target,)], "wrong_target")
            revoked = db.execute("SELECT 1 FROM revocations WHERE id=?", (rid,)).fetchone() is not None
            row = db.execute("SELECT decision, signature FROM approvals WHERE id=?", (rid,)).fetchone()
            require(row is not None, "unknown_approval")
            raw, signature = row
            require(hashlib.sha256(raw).hexdigest() == message["decision_sha256"], "decision_mismatch")
            finish = message["phase"] == "finish"
            if not finish:
                require(not revoked, "approval_revoked")
                approval.verify_signature(raw, signature, self.signers, principal=execution.PRINCIPAL,
                                          namespace=execution.NAMESPACE)
                policy, _ = self.policy_observation()
                require(self._validate(raw, policy, int(time.time())) == request, "request_mismatch")
            binding = admission.fingerprint(message)
            seq, = db.execute("SELECT MAX(seq) FROM changes").fetchone()
            channel.send({"binding": binding, "sequence": seq, "revoked": revoked})
            if finish:
                return
            # The unpredictable second challenge is generated only after the executor's COMMIT.
            response = channel.receive()
            require(set(response) == {"binding", "committed"} and response["binding"] == binding
                    and admission.matches(response["committed"], "[a-f0-9]{64}"), "invalid_ack")
            active(request)
            channel.send({"accepted": admission.fingerprint(response)})


class FixtureCoordinator(a3.OfflineCoordinator):
    ledger_id = LEDGER_ID

    def __init__(self, db, order, connect, decision_for, signers, evidence_for, observe, fixture_engine,
                 reviewer, ledger_pin, *, role_uids):
        self.ledger = db
        self.role_uids = role_uids
        self.ledger_pin = ledger_pin
        self.order = order
        self.connect = connect  # Trusted launch adapter yields one authenticated, connected socket.
        self.decision_for = decision_for  # Independent exact decision and signature; no approval DB handle.
        self.signers = signers
        self.evidence_for = evidence_for
        self.observe = observe
        self.engine = fixture_engine
        self.review_authority = reviewer

    def _transaction(self, *, readonly=False):
        require(file_identity(self.ledger) == self.ledger_pin, "ledger_replaced")
        return super()._transaction(readonly=readonly)

    @contextmanager
    def _exchange(self, request, phase, digest):
        message = {"request": request, "phase": phase, "nonce": os.urandom(32).hex(), "decision_sha256": digest,
                   "contract_digest": execution.REVIEWED_FILES["contract_digest"][1]}
        binding = admission.fingerprint(message)
        try:
            with self.order.hold(), self.connect() as sock:
                authenticate_peer(sock, *self.role_uids)
                channel = Channel(sock)
                channel.send(message)
                reply = channel.receive()
                require(set(reply) == {"binding", "sequence", "revoked"} and reply["binding"] == binding
                        and type(reply["sequence"]) is int and 0 < reply["sequence"] < 2**63
                        and type(reply["revoked"]) is bool, "invalid_grant")
                require(phase == "finish" or not reply["revoked"], "approval_revoked")
                yield message, reply
                if phase != "finish":
                    challenge = {"binding": binding, "committed": os.urandom(32).hex()}
                    channel.send(challenge)
                    require(channel.receive() == {"accepted": admission.fingerprint(challenge)}, "invalid_ack")
                    active(request)
                    with self._transaction() as db:
                        db.execute("UPDATE authorizations SET confirmed=1 WHERE nonce=?", (message["nonce"],))
                    active(request)
        except (OSError, sqlite3.Error):
            raise Refusal("coordination_unavailable") from None

    @staticmethod
    def _check_sequence(db, sequence):
        previous, = db.execute("SELECT COALESCE(MAX(approval_sequence),0) FROM authorizations").fetchone()
        require(sequence >= previous, "approval_history_regressed")

    @contextmanager
    def _gate(self, request, phase):
        try:
            raw, signature = self.decision_for(request["request_id"])
        except (OSError, KeyError, ValueError, TypeError):
            raise Refusal("decision_unavailable") from None
        digest = hashlib.sha256(raw).hexdigest()
        with self._exchange(request, phase, digest) as (message, reply), self._transaction() as db:
            self._check_sequence(db, reply["sequence"])
            self._ledger_policy(db, request)
            if phase in ("activation", "verify"):
                confirmed = db.execute("SELECT 1 FROM authorizations WHERE request_id=? AND phase='claim' "
                                       "AND confirmed=1 AND decision_sha256=?", (request["request_id"], digest))
                require(confirmed.fetchone() is not None, "unconfirmed_claim")
            yield db, lambda: self._verify_copy(raw, signature, request)
            db.execute("INSERT INTO authorizations VALUES(?,?,?,?,?,?,?,0)",
                       (message["nonce"], phase, request["request_id"], admission.fingerprint(request),
                        digest, message["contract_digest"], reply["sequence"]))
            active(request)

    def _result(self, db, plan, seen, activated):
        unresolved = db.execute("SELECT 1 FROM authorizations WHERE request_id=? AND phase!='prepare' "
                                "AND confirmed=0", (plan.request_id,)).fetchone()
        if unresolved:
            a3.remember(db, seen)
            return "outcome_uncertain"
        return super()._result(db, plan, seen, activated)

    @contextmanager
    def _finish_gate(self, plan, reviewer):
        require(reviewer is None, "cross_store_operator_review_required")
        with self._transaction(readonly=True) as db:
            row = ledger._get_row(db, plan.request_id)
            request = admission.parse(row["request_json"].encode())
        with self._exchange(request, "finish", plan.bundle_digest) as (_, reply), self._transaction() as db:
            self._check_sequence(db, reply["sequence"])
            yield db, reply["revoked"]

    def reconcile(self, rid):
        raise Refusal("cross_store_operator_review_required")
