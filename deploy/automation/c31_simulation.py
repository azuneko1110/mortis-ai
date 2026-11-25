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

    def write(self, key, value, label, *, file=False):
        self._visible[key] = deepcopy(value)
        if file:
            self.clock.point(label + ".file_sync")
            self.clock.point(label + ".dir_sync")
        else:
            self.clock.point(label + ".commit")
        self._durable[key] = deepcopy(value)
        self.clock.point(label + ".ack")


class Ordering:
    """Two distinct shared holders exclude the single approval writer."""
    def __init__(self):
        self.holders = set()
        self.waiters = []

    @contextmanager
    def shared(self, holder):
        require(holder not in self.holders, "lock_reentry")
        self.holders.add(holder)
        try:
            yield
        finally:
            self.holders.remove(holder)
            if not self.holders:
                queued, self.waiters = self.waiters, []
                for writer in queued:
                    writer()

    def exclusive(self, writer):
        if self.holders:
            self.waiters.append(writer)
        else:
            writer()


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

    def send(self, kind, recipient, gate, body, reply=None):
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


def exchange(caller, peer, gate, kind, body, reply_kind, respond):
    """Direct challenged RPC; callbacks run only after the addressed endpoint accepts."""
    challenge = caller.send(kind, peer.role, gate, body)
    request = peer.receive(challenge, caller.role, kind, gate)
    reply = peer.send(reply_kind, caller.role, gate, respond(request), challenge)
    return caller.receive(reply, peer.role, reply_kind, gate, challenge)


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

    def status(self, rid):
        return self.store.read(rid)

    def admit(self, handle, rid, job, instance):
        self.check(handle)
        require(self.store.read(rid) is None, "launch_consumed")
        require(all(r["closure"] for r in self.store.snapshot().values()), "target_blocked")
        self.store.write(rid, dict(job=job, closure=None), "outside.launch")
        self._registered[job] = instance

    def admitted(self, handle, rid, job):
        self.check(handle)
        require(self.store.read(rid) == dict(job=job, closure=None), "launch_inactive")

    def close(self, handle, rid, job, agreement, instance):
        require(instance is not None and instance is self._registered.get(job), "wrong_closer")
        self.admitted(handle, rid, job)
        self.store.write(rid, dict(job=job, closure=agreement), "outside.close")

    def retire(self):
        self.store.write("retired", True, "outside.retire")


class FakeDaemon:
    """Only the mediator receives this interface. The queue may outlive its caller."""
    def __init__(self, pair):
        self.configured = self.running = tuple(pair)
        self.identity = "fixture-daemon-1"
        self.verifier = None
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
        return dict(configured=self.configured, running=self.running, daemon=self.identity,
                    object_id=self.verifier, state=self.state, safe_spec=(self.db_grants == ("select-schema",)
                    and self.network_peers == ("fixture-db",) and self.mounts == ()),
                    schema_matches=self.schema_matches and self.candidate_claims_success, idle=not self.queue)

    def attempt(self, key):
        self.counts[key]["attempt"] += 1

    def handoff(self, key, verb, operand):
        self.counts[key]["handoff"] += 1
        self.queue[key] = (verb, operand, False)

    def accept(self, key):
        verb, operand, accepted = self.queue[key]
        require(not accepted and verb in ("create", "start", "remove"), "daemon_rejected")
        if operand != self.verifier:
            del self.queue[key]
            raise Refused("object_replaced")
        self.queue[key] = (verb, operand, True)
        self.counts[key]["accepted"] += 1

    def complete(self, key):
        verb, operand, accepted = self.queue[key]
        require(accepted and operand == self.verifier, "daemon_pending")
        if verb == "create":
            require(self.state == "absent", "residual")
            self._next_id += 1
            self.verifier = digest(["fake-container", self._next_id])
            self.state = "created"
        elif verb == "start":
            require(self.state == "created", "bad_verifier_state")
            self.state = "exited"
        else:
            require(self.state == "exited", "bad_verifier_state")
            self.verifier, self.state = None, "absent"
        del self.queue[key]
        self.counts[key]["effect"] += 1
        self.operations.append(verb)
        return self.verifier
