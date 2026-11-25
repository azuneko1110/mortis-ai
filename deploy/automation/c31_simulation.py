"""Deterministic primitives for the C3.1 offline model. No host or transport I/O."""
from collections import Counter, defaultdict
from contextlib import contextmanager
from copy import deepcopy
from dataclasses import dataclass
import hashlib
import json


class Refused(Exception):
    pass


class Interrupted(Exception):
    """A failed barrier cuts the current job's control flow."""


def require(condition, reason):
    if not condition:
        raise Refused(reason)


def encode(value):
    return json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(",", ":"),
                      allow_nan=False).encode("ascii")


def digest(value):
    return hashlib.sha256(b"mortis-c-control/3\0" + encode(value)).hexdigest()


ZERO = "0" * 64


class Scheduler:
    """One-shot interventions at named barriers. Only the fixture driver installs hooks."""
    def __init__(self):
        self.now = 0
        self.utc_offset = 0
        self._last_utc = 0
        self.trace = []
        self._hooks = defaultdict(list)
        self._serial = 0

    def utc(self):
        sample = self.now + self.utc_offset
        require(sample >= self._last_utc, "clock_regressed")
        self._last_utc = sample
        return sample

    def nonce(self):
        self._serial += 1
        return digest(["challenge", self._serial])

    def at(self, name, action):
        self._hooks[name].append(action)

    def point(self, name, value=None):
        self.trace.append(name)
        if self._hooks[name]:
            replacement = self._hooks[name].pop(0)(value)
            if replacement is not None:
                return replacement
        return value

    def crash_at(self, name):
        def interrupt(_):
            raise Interrupted(name)
        self.at(name, interrupt)


class Store:
    """Atomic records. Visible bytes and committed bytes are different model states."""
    def __init__(self, clock):
        self.clock = clock
        self._visible = {}
        self._durable = {}

    def read(self, key, default=None):
        return deepcopy(self._durable.get(key, default))

    def snapshot(self):
        return deepcopy(self._durable)

    def restore(self, image):
        self._durable = deepcopy(image)
        self._visible = deepcopy(image)

    def write(self, key, value, label, *, file=False, validate=None):
        self._visible[key] = deepcopy(value)
        if file:
            self.clock.point(label + ".file_sync")
            self.clock.point(label + ".dir_sync")
        else:
            self.clock.point(label + ".commit")
        if validate is not None:
            validate()  # no scheduling point between validation and the durable assignment
        self._durable[key] = deepcopy(value)
        self.clock.point(label + ".ack")


class Ordering:
    """Two distinct shared holders exclude the single approval writer."""
    def __init__(self):
        self.holders = set()
        self.waiters = []
        self.writing = False
        self.stopped = set()

    def drain(self):
        while self.waiters and not self.holders and not self.writing:
            writer = self.waiters.pop(0)
            self.writing = True
            try:
                writer()
            finally:
                self.writing = False

    def release(self, holder):
        self.stopped.discard(holder)
        self.holders.discard(holder)
        self.drain()

    @contextmanager
    def shared(self, holder):
        require(not self.writing, "approval_writer_busy")
        require(holder not in self.holders, "lock_reentry")
        self.holders.add(holder)
        try:
            yield
        finally:
            if holder not in self.stopped:
                self.release(holder)

    def exclusive(self, writer):
        pending = bool(self.holders or self.writing)
        self.waiters.append(writer)
        self.drain()
        return "pending" if pending else "committed"


# Closed body schemas for the reviewed C3.1 profile. PROPOSE is outside the control channel.
BODY_KEYS = {
    "PROPOSE": "request_id",
    "OBS_READY": "context predecessor result journal_digest",
    "OBS_CHALLENGE": "ready_digest",
    "OBS_REPORT": "ready_digest sample_generation sampled_ms until_ms origin observed_id fleet_digest finish_summary",
    "OPEN": "job_digest phase",
    "OWNER_READY": "snapshot_handle owner_sequence decision_digest",
    "COMMIT_CHALLENGE": "snapshot_handle pending_event_sequence",
    "OWNER_COMMIT_ACK": "snapshot_handle pending_event_sequence owner_sequence",
    "PROVE_COMMIT": "gate_digest",
    "READ_CHALLENGE": "gate_digest",
    "COMMIT_PROOF": "projection projection_digest store_identity",
    "READ_PROOF": "projection projection_digest store_identity",
    "USE_CHALLENGE": "snapshot_handle projection_digest",
    "OWNER_USE_ACK": "snapshot_handle projection_digest owner_sequence decision_digest",
    "FINISH_CHALLENGE": "job_digest installation generation target request_id decision_digest journal_id final_journal_digest claim_projection_digest",
    "FINISH_EVIDENCE": "query store_identity snapshot_handle publication_seq request_seq store_seq disposition",
}


@dataclass(frozen=True)
class Packet:
    """Only the switch can authenticate its registration, bytes and recipient."""
    instance: object
    wire: bytes


class Switch:
    def __init__(self, clock):
        self.clock = clock
        self.instances = {}
        self.sent = {}

    def stop(self, role):
        require(role in self.instances, "wrong_peer")
        self.instances[role] = None

    def register(self, role):
        port = Port(self, role)
        self.instances[role] = port.instance
        return port


class Port:
    def __init__(self, switch, role):
        self._switch = switch
        self.role = role
        self.instance = object()
        self._sent = Counter()
        self._received = Counter()

    def check_live(self):
        require(self.instance is self._switch.instances.get(self.role), "wrong_peer")

    def send(self, kind, recipient, gate, body, reply=None):
        self.check_live()
        self._sent[recipient] += 1
        header = dict(v=3, kind=kind, sender=self.role, recipient=recipient, gate_digest=gate,
                      seq=self._sent[recipient], challenge=self._switch.clock.nonce(),
                      reply_to=ZERO if reply is None else frame_digest(reply), body_digest=digest(body))
        raw = encode([header, body])
        require(len(raw) <= 6144, "oversized_frame")
        packet = Packet(self.instance, len(raw).to_bytes(4, "big") + raw)
        self._switch.sent[packet] = self._switch.instances.get(recipient)
        return packet

    def receive(self, packet, sender, kind, gate, reply=None):
        packet = self._switch.clock.point(f"ipc.{kind}.{self.role}", packet)
        require(isinstance(packet, Packet) and self._switch.sent.get(packet) is self.instance
                and packet.instance is self._switch.instances.get(sender)
                and self.instance is self._switch.instances.get(self.role), "wrong_peer")
        header, body = json.loads(packet.wire[4:])
        require(header["kind"] == kind and header["recipient"] == self.role and header["sender"] == sender
                and header["gate_digest"] == gate and header["body_digest"] == digest(body)
                and header["seq"] == self._received[sender] + 1
                and header["reply_to"] == (frame_digest(reply) if reply else ZERO), "stale_frame")
        keys = set(BODY_KEYS[kind].split())
        if kind == "OWNER_READY" and reply and json.loads(reply.wire[4:])[1]["phase"] == "claim":
            keys.update(("store_identity", "publication_seq", "disposition"))
        require(isinstance(body, dict) and set(body) == keys, "invalid_body")
        self._received[sender] = header["seq"]
        return body


def frame_digest(packet):
    return digest(json.loads(packet.wire[4:])[0])


def handler(port, sender, kind, reply_kind, answer):
    """The recipient owns the responding port and the fixed request handler."""
    def dispatch(gate, challenge):
        request = port.receive(challenge, sender, kind, gate)
        return port.send(reply_kind, sender, gate, answer(gate, request), challenge)
    return dispatch


def exchange(caller, recipient, gate, kind, body, reply_kind, dispatch):
    challenge = caller.send(kind, recipient, gate, body)
    reply = dispatch(gate, challenge)
    return caller.receive(reply, recipient, reply_kind, gate, challenge)


class Lifecycle:
    """Outside storage and non-copyable instance handle survive rollback of the guest."""
    def __init__(self, clock):
        self.store = Store(clock)
        self.handle = object()
        self.available = True
        self._registered = {}

    def check(self, handle):
        require(self.available and handle is self.handle and not self.store.read("retired"),
                "lineage_denied")

    def record(self, rid):
        row = self.store.read(rid)
        if row is None:
            return {}
        require(isinstance(row, dict) and set(row) == {"grant", "admission"} and isinstance(row["grant"], dict),
                "invalid_outside_record")
        admission = row["admission"]
        require(admission is None or (isinstance(admission, dict) and set(admission) == {"job", "closure"}
                and admission["job"] == row["grant"]["job"]), "invalid_outside_record")
        return row

    def status(self, rid):
        return self.record(rid).get("admission")

    def selected(self, rid):
        return self.record(rid).get("grant")

    def next_launch(self):
        return digest(["outside-launch", len(self.store.snapshot()) + 1])

    def grant(self, job):
        """Independent operator fixture selects the exact job before a request arrives."""
        def eligible():
            self.check(self.handle)
            require(self.store.read(job.rid) is None and job.launch == self.next_launch(), "grant_conflict")
        grant = dict(identity=job.identity, launch=job.launch, job=job.binding)
        self.store.write(job.rid, dict(grant=grant, admission=None), "outside.grant", validate=eligible)

    def selected_launch(self, handle, rid):
        self.check(handle)
        grant = self.selected(rid)
        require(grant, "outside_denied")
        return grant["launch"]

    def admit(self, handle, job):
        def eligible():
            self.check(handle)
            require(self.store.clock.utc() < job.decision.expires, "approval_expired")
            require(self.selected(job.rid) == dict(identity=job.identity, launch=job.launch, job=job.binding),
                    "outside_denied")
            require(self.status(job.rid) is None, "launch_consumed")
            require(all(not row["admission"] or row["admission"]["closure"]
                        for row in self.store.snapshot().values()), "target_blocked")
        eligible()
        record = dict(grant=self.selected(job.rid), admission=dict(job=job.binding, closure=None))
        self.store.write(job.rid, record, "outside.launch", validate=eligible)
        self.admitted(handle, job.rid, job.binding)
        # Only this live return capability may attach the original supervisor's mediator.
        def attach(instance):
            self.admitted(handle, job.rid, job.binding)
            require(job.binding not in self._registered, "launch_consumed")
            self._registered[job.binding] = instance
            return lambda agreement: self.close(handle, job.rid, job.binding, agreement, instance)
        return attach

    def admitted(self, handle, rid, job):
        self.check(handle)
        require(self.status(rid) == dict(job=job, closure=None) and self.selected(rid)["job"] == job, "launch_inactive")

    def close(self, handle, rid, job, agreement, instance):
        require(instance is not None and instance is self._registered.get(job), "wrong_closer")
        self.admitted(handle, rid, job)
        record = dict(grant=self.selected(rid), admission=dict(job=job, closure=agreement))
        self.store.write(rid, record, "outside.close",
                         validate=lambda: self.admitted(handle, rid, job))

    def retire(self):
        self.store.write("retired", True, "outside.retire")


class FakeDaemon:
    """Only the mediator receives this interface. The queue may outlive its caller."""
    def __init__(self, pair):
        self.configured = self.running = tuple(pair)
        self.identity = "fixture-daemon-1"
        self.verifier = None
        self.verifier_image = None
        self.verifier_role = None
        self.state = "absent"
        self.db_grants = ("select-schema",)
        self.network_peers = ("fixture-db",)
        self.mounts = ()
        self.candidate_claims_success = True
        self.schema_matches = True
        self.queue = {}
        self.counts = defaultdict(Counter)
        self.operations = []
        self._next_id = 0

    def inspect(self):
        safe = self.db_grants == ("select-schema",) and self.network_peers == ("fixture-db",) and not self.mounts
        return dict(configured=self.configured, running=self.running, daemon=self.identity,
                    object_id=self.verifier, image=self.verifier_image, role=self.verifier_role,
                    state=self.state, safe_spec=safe,
                    schema_matches=self.schema_matches and self.candidate_claims_success, idle=not self.queue)

    def attempt(self, key):
        self.counts[key]["attempt"] += 1

    def handoff(self, key, verb, operand, image, role):
        self.counts[key]["handoff"] += 1
        self.queue[key] = (verb, operand, image, role, False)

    def accept(self, key):
        verb, operand, image, role, accepted = self.queue[key]
        require(not accepted and verb in ("create", "start", "remove"), "daemon_rejected")
        if operand != self.verifier:
            del self.queue[key]
            raise Refused("object_replaced")
        if verb != "create" and (image, role) != (self.verifier_image, self.verifier_role):
            del self.queue[key]
            raise Refused("verifier_replaced")
        self.queue[key] = (verb, operand, image, role, True)
        self.counts[key]["accepted"] += 1

    def complete(self, key):
        verb, operand, image, role, accepted = self.queue[key]
        require(accepted and operand == self.verifier, "daemon_pending")
        if verb != "create":
            require((image, role) == (self.verifier_image, self.verifier_role), "verifier_replaced")
        if verb == "create":
            require(self.state == "absent", "residual")
            self._next_id += 1
            self.verifier = digest(["fake-container", self._next_id])
            self.verifier_image, self.verifier_role = image, role
            self.state = "created"
        elif verb == "start":
            require(self.state == "created", "bad_verifier_state")
            self.state = "exited"
        else:
            require(self.state == "exited", "bad_verifier_state")
            self.verifier, self.state = None, "absent"
            self.verifier_image = self.verifier_role = None
        del self.queue[key]
        self.counts[key]["effect"] += 1
        self.operations.append(verb)
        return dict(verb=verb, object_id=self.verifier if verb == "create" else operand, image=image, role=role)
