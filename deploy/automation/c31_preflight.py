"""One full, no-op, synthetic Phase C preflight. Only Simulation is a test driver."""
from contextlib import contextmanager
from dataclasses import asdict, dataclass

from .c31_simulation import (PINNED_INCARNATION, VERIFIER_GRANTS, VERIFIER_MOUNTS, VERIFIER_PEERS,
                             FakeDaemon, Lifecycle, Ordering, Refused, Scheduler, Store, Switch,
                             confinement, digest, exchange, frame_digest, handler, require)
from .rehearsal_request import fingerprint


A, B = "a" * 32, "b" * 32
TARGET = "synthetic-c31"
INSTALL = "fixture-installation"
STORE_ID = "fixture-approval-store"
LEDGER_ID = "fixture-execution-ledger"
PAIR = tuple("fixture:" + digest(s) for s in ("frontend", "backend"))
VERBS = ("create", "start", "remove")
STATES = ("absent", "created", "exited", "absent")


def plan_entry(ordinal):
    policy = confinement(VERIFIER_PEERS, VERIFIER_MOUNTS, VERIFIER_GRANTS)
    return dict(ordinal=ordinal, phase="submit", verb=VERBS[ordinal - 1], image=PAIR[1], role="verifier", predecessor=ordinal - 1,
                confinement=policy, incarnation=PINNED_INCARNATION,
                operands_digest=digest([PAIR[1], "absent" if ordinal == 1 else "result-of-create", policy, PINNED_INCARNATION]),
                expected_before_digest=digest([PAIR, STATES[ordinal - 1]]),
                expected_after_digest=digest([PAIR, STATES[ordinal]]))


PLAN = digest([plan_entry(i) for i in (1, 2, 3)])
BASELINE = digest([PAIR, PAIR, "fixture-daemon-1"])


@dataclass(frozen=True)
class Decision:
    request_id: str
    signature: str
    target: str = TARGET
    scope: str = "full"
    mode: str = "preflight"
    pair: tuple = PAIR
    expires: int = 100
    evidence: str = "fixture-verified-publisher-ci-manifest-cache"
    plan: str = PLAN


def signed_fixture(rid):
    """Ideal signature verification: only these exact two decision bytes are attested."""
    require(rid in (A, B), "unknown_decision")
    return Decision(rid, {A: "fixture-attestation-A", B: "fixture-attestation-B"}[rid])


def decision_digest(decision):
    content = asdict(decision)
    del content["signature"]
    return fingerprint(content)


def request_fingerprint(decision):
    return fingerprint(dict(request_id=decision.request_id, target=decision.target, scope=decision.scope,
                            mode=decision.mode, pair=decision.pair, expires=decision.expires,
                            evidence=decision.evidence))


def validate(decision):
    require(decision == signed_fixture(decision.request_id), "invalid_signature")


@dataclass(frozen=True)
class Job:
    decision: Decision
    launch: str

    @property
    def rid(self):
        return self.decision.request_id

    @property
    def journal(self):
        return digest([INSTALL, self.rid, "reserved-journal"])[:32]

    @property
    def identity(self):
        return dict(installation=INSTALL, generation=1, target=TARGET, request_id=self.rid,
                    decision_digest=decision_digest(self.decision), journal_id=self.journal)

    @property
    def binding(self):
        return digest(dict(self.identity, daemon_id="fixture-daemon", incarnation=PINNED_INCARNATION,
                           boot="fixture-boot", launch=self.launch, profile="full-noop-preflight",
                           peers_digest=digest(["registered-fixture-peers", self.launch]),
                           fingerprint=request_fingerprint(self.decision), manifest_digest=digest(PAIR),
                           policy_digest=digest("fixture-readonly-schema-verifier"), contract_digest=digest("fixture-c-v3"),
                           baseline_digest=BASELINE, plan_digest=PLAN, job_nonce=self.launch))


def claim_binding(job, ready):
    validate(job.decision)
    require(ready["store_identity"] == STORE_ID and ready["decision_digest"] == job.identity["decision_digest"]
            and ready["disposition"] == "published"
            and 0 < ready["publication_seq"] <= ready["owner_sequence"], "invalid_publication")
    return dict(store_identity=STORE_ID, request_id=job.rid, fingerprint=request_fingerprint(job.decision),
                decision_digest=ready["decision_digest"], publication_seq=ready["publication_seq"],
                cutoff_seq=ready["owner_sequence"], disposition="published", target=TARGET,
                installation=INSTALL, journal_id=job.journal, job_digest=job.binding)


def publication_pin(decision, publication):
    """Immutable owner status projection in the supervisor's read-only job view."""
    require(publication and publication["store_identity"] == STORE_ID
            and publication["request_id"] == decision.request_id
            and publication["decision_digest"] == decision_digest(decision)
            and 0 < publication["publication_seq"] <= publication["owner_sequence"], "approval_missing")
    return dict(store_identity=STORE_ID, publication_seq=publication["publication_seq"],
                request_id=decision.request_id, target=decision.target, installation=INSTALL,
                fingerprint=request_fingerprint(decision), decision_digest=decision_digest(decision))


def prepare_witness(pin, projection):
    return dict(publication=pin, projection_digest=digest(projection))


class ApprovalOwner:
    def __init__(self, store, clock, exclusive, snapshot_locked):
        self._store = store
        self.clock = clock
        self._exclusive, self._snapshot_locked = exclusive, snapshot_locked
        self._pending = set()

    def publish(self, decision):
        validate(decision)
        return self._change(decision, "published")

    def revoke(self, rid):
        return self._change(signed_fixture(rid), "revoked")

    def _change(self, decision, action):
        rid = decision.request_id
        require(rid not in self._pending, "approval_change_pending")

        def history():
            changes = self._store.read("changes", [])
            previous = [r[1] for r in changes if r[0] == rid]
            require(previous == ([] if action == "published" else ["published"]), "invalid_approval_change")
            return changes

        history()  # refuse an invalid queued operation directly to its requester
        self._pending.add(rid)

        def write():
            try:
                changes = history()  # authoritative read under the exclusive lock
                changes.append((rid, action, decision_digest(decision)))
                self._store.write("changes", changes, "owner." + action)
            finally:
                self._pending.discard(rid)

        return self._exclusive(write)

    def status(self, rid):
        changes = self._store.read("changes", [])
        relevant = [(n, action, d) for n, (request, action, d) in enumerate(changes, 1) if request == rid]
        if not relevant:
            return None
        actions = [action for _, action, _ in relevant]
        require(actions in (["published"], ["published", "revoked"])
                and all(d == relevant[0][2] for _, _, d in relevant), "invalid_approval_history")
        pub, _, decision = relevant[0]
        latest, disposition, _ = relevant[-1]
        return dict(request_id=rid, store_identity=STORE_ID, decision_digest=decision, owner_sequence=len(changes),
                    publication_seq=pub, request_seq=latest, disposition=disposition)

    def snapshot(self, job):
        require(self._snapshot_locked(), "lock_ownership")
        publication = self.status(job.rid)
        require(publication and publication["decision_digest"] == job.identity["decision_digest"],
                "approval_missing")
        return dict(publication, snapshot_handle=self.clock.nonce())


class OwnerSession:
    """One snapshot joined by both peers; two direct replies even for evidence-only finish."""
    def __init__(self, port, owner, job, phase, gate, pin):
        self.port, self.job, self.phase, self.gate = port, job, phase, gate
        self.clock = owner.clock
        self._snapshot = owner.snapshot(job)
        require(publication_pin(job.decision, self._snapshot) == pin, "publication_changed")
        self._finish_query = None

    def live(self):
        require(self._snapshot["disposition"] == "published", "approval_revoked")
        require(self.clock.utc() < self.job.decision.expires, "approval_expired")

    def client(self, role):
        def ready(gate, query):
            self.live()
            require(query == {"job_digest": self.job.binding, "phase": self.phase}, "wrong_job")
            fields = ["snapshot_handle", "owner_sequence", "decision_digest"]
            if self.phase == "claim":
                fields += ["store_identity", "publication_seq", "disposition"]
            return {k: self._snapshot[k] for k in fields}

        def ack(gate, query):
            self.live()
            require(query["snapshot_handle"] == self._snapshot["snapshot_handle"], "wrong_snapshot")
            result = dict(query, owner_sequence=self._snapshot["owner_sequence"])
            if role == "actuator":
                result["decision_digest"] = self._snapshot["decision_digest"]
            return result

        routes = {}
        def bind(kind, reply, answer):
            routes[kind] = handler(self.port, role, kind, reply, answer)
        if self.phase == "finish":
            bind("FINISH_CHALLENGE", "FINISH_EVIDENCE", self.finish_evidence)
        else:
            bind("OPEN", "OWNER_READY", ready)
            if role == "actuator":
                bind("USE_CHALLENGE", "OWNER_USE_ACK", ack)
            else:
                bind("COMMIT_CHALLENGE", "OWNER_COMMIT_ACK", ack)

        def deliver(kind, gate, packet):
            require(gate == self.gate and kind in routes, "wrong_owner_gate")
            return routes[kind](gate, packet)
        return OwnerClient(self.gate, self.phase, self.job.binding, deliver)

    def finish_evidence(self, gate, q):
        require(all(q[k] == v for k, v in self.job.identity.items())
                and q["job_digest"] == self.job.binding, "finish_job")
        if self._finish_query is not None:
            require(q == self._finish_query, "finish_query_mismatch")
        self._finish_query = q
        snap = self._snapshot
        body = dict(query=q, store_identity=snap["store_identity"], snapshot_handle=snap["snapshot_handle"],
                    publication_seq=snap["publication_seq"], request_seq=snap["request_seq"],
                    store_seq=snap["owner_sequence"], disposition=snap["disposition"])
        return body


@dataclass(frozen=True)
class OwnerClient:
    gate: str
    phase: str
    job_digest: str
    deliver: object

    def call(self, caller, kind, body, reply):
        def route(gate, packet):
            return self.deliver(kind, gate, packet)
        return exchange(caller, "owner", self.gate, kind, body, reply, route)

    def ready(self, caller):
        return self.call(caller, "OPEN", dict(job_digest=self.job_digest, phase=self.phase), "OWNER_READY")

    def ack(self, caller, kind, body):
        reply = "OWNER_USE_ACK" if kind == "USE_CHALLENGE" else "OWNER_COMMIT_ACK"
        return self.call(caller, kind, body, reply)

    def finish_reply(self, caller, query):
        challenge = caller.send("FINISH_CHALLENGE", "owner", self.gate, query)
        return challenge, self.deliver("FINISH_CHALLENGE", self.gate, challenge)

    def receive_finish(self, caller, query, claim, delivery):
        challenge, reply = delivery
        evidence = caller.receive(reply, "owner", "FINISH_EVIDENCE", self.gate, challenge)
        require(evidence["query"] == query and all(query[k] == claim[k] for k in
                ("request_id", "journal_id", "installation", "target", "job_digest", "decision_digest"))
                and evidence["store_identity"] == claim["store_identity"]
                and evidence["publication_seq"] == claim["publication_seq"]
                and query["decision_digest"] == claim["decision_digest"]
                and evidence["store_seq"] >= claim["cutoff_seq"], "finish_publication")
        pub, change, high = (evidence[k] for k in ("publication_seq", "request_seq", "store_seq"))
        valid = change == pub if evidence["disposition"] == "published" else pub < change
        require(evidence["disposition"] in ("published", "revoked") and valid and change <= high,
                "finish_disposition")
        return evidence


def step_context(job, phase, ordinal, nonce):
    entry = plan_entry(ordinal) if phase == "submit" else [PLAN, phase, 0]
    return dict(job_digest=job.binding, phase=phase, ordinal=ordinal, entry_digest=digest(entry),
                gate_nonce=nonce)


def expected_view(index, object_id):
    return dict(configured=PAIR, running=PAIR, daemon="fixture-daemon-1", object_id=object_id,
                state=STATES[index], image=PAIR[1] if object_id else None,
                role="verifier" if object_id else None, confinement=digest(plan_entry(1)["confinement"]),
                schema_matches=True, idle=True)


def observation_gate(context, state, ready, report):
    return digest(dict(context, expected_ledger_state=state, previous_journal_digest=ready["journal_digest"],
                       observation_digest=digest(report)))


class Inspector:
    """Fixed observation capability. Prepare receives only this interface."""
    def __init__(self, inspect, clock):
        self._inspect, self.clock = inspect, clock
        self.generation = 0

    def sample(self, ready_hash, origin, final):
        self.generation += 1
        view = self._inspect()
        return dict(ready_digest=ready_hash, sample_generation=self.generation,
                    sampled_ms=self.clock.now, until_ms=self.clock.now + 10, origin=origin,
                    observed_id=view["object_id"], fleet_digest=digest(view), finish_summary=final)

    def inspect_before(self, expected):
        require(digest(self._inspect()) == expected, "fleet_changed")


@dataclass(frozen=True)
class TransportBarriers:
    partial: object
    last_byte: object
    before_accept: object
    accepted: object
    completed: object


class Mediator(Inspector):
    def __init__(self, endpoint, clock, barriers, interlock, allow_submit, live, close):
        super().__init__(endpoint.inspect, clock)
        self._endpoint, self._barriers = endpoint, barriers
        self.interlock, self._allow_submit = interlock, allow_submit
        self.live, self.close = live, close

    def send(self, job, ordinal, operand, report, deadline, check_evidence):
        key = (INSTALL, job.rid, "submit", ordinal)
        def check():
            self.interlock()
            require(self.clock.now < min(deadline, report["until_ms"]) and self.clock.utc() < job.decision.expires,
                    "expired_cutoff")
            self._allow_submit()
            check_evidence()
            self.inspect_before(report["fleet_digest"])
        check()
        self._endpoint.attempt(key)
        self._barriers.partial()
        check()
        sent = False
        def deliver():
            nonlocal sent
            self.interlock()
            require(not sent and self.clock.now < min(deadline, report["until_ms"])
                    and self.clock.utc() < job.decision.expires, "handoff_timeout")
            self._allow_submit()
            check_evidence()
            entry = plan_entry(ordinal)
            sent = True
            self._endpoint.handoff(key, entry, operand, report["fleet_digest"])
        self._barriers.last_byte(deliver)
        deliver()
        return key

    def await_result(self, key):
        self._barriers.before_accept()
        self.live()
        self._endpoint.accept(key)
        self._barriers.accepted()
        self.live()
        result = self._endpoint.complete(key)
        self._barriers.completed()
        return result


class LedgerReader:
    """Only a read capability. Returned values are detached snapshots."""
    def __init__(self, read):
        self._read = read

    def status(self, rid):
        return self._read(rid, {})

    def projection(self, rid, gate):
        row = self._read(rid)
        require(row and row["confirmed"] and row["projection"][4] == gate, "unconfirmed_projection")
        return proof(row["projection"])


def proof_handler(port, kind, reply_kind, read):
    def answer(gate, query):
        require(query == {"gate_digest": gate}, "wrong_proof_gate")
        return read(gate)
    return handler(port, "actuator", kind, reply_kind, answer)


def proof(projection):
    return dict(projection=projection, projection_digest=digest(projection), store_identity=LEDGER_ID)


class Committer:
    def __init__(self, store, job, port, clock, pin, check_transition):
        self._store, self.job, self.port, self.clock = store, job, port, clock
        self._publication = dict(pin)
        self._check_transition = check_transition
        self.last_generation = 0

    def row(self):
        return self._store.read(self.job.rid, {})

    def challenge(self, context, ready_packet):
        # The preliminary frame is checked before issuing a new challenge.
        preliminary = digest(context)
        ready = self.port.receive(ready_packet, "actuator", "OBS_READY", preliminary)
        require(ready["context"] == context, "wrong_observation_gate")
        require(context == step_context(self.job, context["phase"], context["ordinal"], context["gate_nonce"]),
                "wrong_plan")
        self.context = context
        row = self.row()
        require(digest(row) == self.predecessor_digest, "predecessor_changed")
        index = row.get("ordinal", 0)
        require(ready["predecessor"] == index, "undurable_predecessor")
        result = ready["result"]
        if index:
            require(row["confirmed"] and result and result["ordinal"] == index
                    and result["confirmed_projection_digest"] == digest(row["projection"])
                    and result["entry_digest"] == step_context(self.job, "submit", index, "")["entry_digest"]
                    and result["outcome"] == "completed", "result_mismatch")
        else:
            require(result is None, "unexpected_result")
        started = self.clock.now
        challenge = self.port.send("OBS_CHALLENGE", "actuator", preliminary,
                                   dict(ready_digest=frame_digest(ready_packet)), ready_packet)
        self._pending_observation = ready, ready_packet, challenge, preliminary, started
        return challenge

    def observe(self, reply, job_state):
        ready, ready_packet, challenge, preliminary, started = self._pending_observation
        del self._pending_observation
        row = self.row()
        index = row.get("ordinal", 0)
        result = ready["result"]
        report = self.port.receive(reply, "actuator", "OBS_REPORT", preliminary, challenge)
        require(report["ready_digest"] == frame_digest(ready_packet)
                and report["sample_generation"] > self.last_generation
                and started <= report["sampled_ms"] <= self.clock.now < report["until_ms"] <= report["sampled_ms"] + 10,
                "stale_observation")
        self.last_generation = report["sample_generation"]
        self.final_head = ready["journal_digest"]
        origin = report["origin"]
        expected_id = None
        if index in (1, 2):
            bound = result if index == 1 else row["origin"]
            require(origin == bound and origin["object_id"], "origin_mismatch")
            expected_id = origin["object_id"]
        else:
            require(origin is None, "unexpected_origin")
        require(report["observed_id"] == expected_id
                and report["fleet_digest"] == digest(expected_view(index, expected_id)), "fleet_changed")
        require(job_state == row.get("state", "absent"), "wrong_predecessor")
        self.observed_gate = observation_gate(ready["context"], job_state, ready, report)
        self.report = report

    @staticmethod
    def recover(store):
        for rid, row in store.snapshot().items():
            if not isinstance(row, dict) or row.get("state") != "started":
                continue
            previous = row.get("projection")
            events = row.get("events")
            # Preserve inconsistent bytes for review. Recovery can only append to a known head.
            if (isinstance(events, list) and len(events) >= 3 and isinstance(previous, list)
                    and len(previous) >= 10 and previous == events[-1] and row.get("event") == len(events)
                    and previous[7] == len(events) and isinstance(row.get("prepare"), dict)
                    and row["prepare"].get("projection_digest") == digest(events[1])
                    and row.get("owner_sequence") == previous[8]):
                row["event"] += 1
                recovery = [*previous[:4], digest(["interrupted", digest(previous)]), "started",
                            "outcome_uncertain", row["event"], row["owner_sequence"], False]
                row["events"].append(recovery)
                row.update(state="outcome_uncertain", projection=recovery, confirmed=False)
                store.write(rid, row, "ledger.recovery")

    def finish_query(self):
        return dict(self.job.identity, job_digest=self.job.binding,
                    final_journal_digest=self.final_head, claim_projection_digest=self.row()["claim_digest"])

    def terminal(self, session, delivery, deadline):
        evidence = session.receive_finish(self.port, self.finish_query(), self.row()["claim"], delivery)
        gate = digest([session.gate, digest(evidence)])
        self.transition("finish", 0, gate, session, deadline, evidence)

    def transition(self, phase, ordinal, gate, session, deadline, final_evidence=None):
        require(session.gate == self.observed_gate and self.context["phase"] == phase
                and self.context["ordinal"] == ordinal, "different_observations")
        report = self.report
        validate(self.job.decision)
        row = self.row()
        require(digest(row) == self.predecessor_digest, "predecessor_changed")
        old = row.get("state", "absent")
        previous = row.get("ordinal", 0)
        states = {"prepare": ("absent", "approved"), "claim": ("approved", "started"),
                  "submit": ("started", "started"), "finish": ("started", "completed")}
        required, new = states[phase]
        require(old == required and (not row or row["confirmed"]), "illegal_transition")
        if phase == "submit":
            require(ordinal == previous + 1 and ordinal in (1, 2, 3), "wrong_ordinal")
        if phase == "claim":
            # The Ledger's active-slot constraint is additional to the coordinator's
            # effective-status check at the actual commit.
            for other in self._store.snapshot().values():
                require(other["state"] not in ("started", "outcome_uncertain"), "target_blocked")
        binding = row.get("claim")
        if phase == "finish":
            require(previous == 3 and report["finish_summary"] == dict(outcome="completed",
                    quiescence_digest=quiescence_digest(verifier_receipts(row["origin"]["object_id"]),
                                                        report["fleet_digest"])) and final_evidence, "incomplete_finish")
            seq = final_evidence["store_seq"]
            if final_evidence["disposition"] == "revoked":
                new = "outcome_uncertain"
        else:
            ready = session.ready(self.port)
            require(ready["decision_digest"] == self.job.identity["decision_digest"], "wrong_decision")
            seq = ready["owner_sequence"]
            if phase == "claim":
                binding = claim_binding(self.job, ready)
                require(binding["publication_seq"] == self._publication["publication_seq"], "claim_mismatch")
        require(seq >= max(self._publication["publication_seq"], row.get("owner_sequence", 0)), "owner_regressed")
        seqno = row.get("event", 0) + 1
        projection = [INSTALL, self.job.rid, request_fingerprint(self.job.decision), self.job.journal,
                      gate, old, new, seqno, seq, True]
        if phase == "claim":
            projection.append(binding)
        record = dict(row, state=new, event=seqno, owner_sequence=seq, claim=binding,
                      ordinal=ordinal if phase == "submit" else previous, origin=report["origin"],
                      projection=projection, confirmed=False)
        record["events"] = row.get("events", [])[:]

        def valid_at_commit():
            self.port.check_live()
            self._check_transition(phase)
            require(report["sampled_ms"] <= self.clock.now < min(report["until_ms"], deadline), "gate_expired")
            if phase != "finish":
                require(self.clock.utc() < self.job.decision.expires, "approval_expired")

        predecessor = row
        def commit_guard():
            valid_at_commit()
            require(self.row() == predecessor, "predecessor_changed")

        if phase != "finish":
            pending = projection[:]
            pending[9] = False
            record["events"].append(pending)
            record["projection"] = pending
            self._store.write(self.job.rid, record, "ledger.pending", validate=commit_guard)
            valid_at_commit()
            predecessor = self.row()
            require(predecessor == record, "predecessor_changed")
            payload = dict(snapshot_handle=ready["snapshot_handle"], pending_event_sequence=seqno)
            ack = session.ack(self.port, "COMMIT_CHALLENGE", payload)
            require(ack == dict(payload, owner_sequence=seq), "wrong_commit_ack")
        if phase != "finish":
            record["event"] += 1
            projection[7] = record["event"]
        record.update(confirmed=True, projection=projection)
        record["events"].append(projection)
        if phase == "prepare":
            record["prepare"] = prepare_witness(self._publication, projection)
        if phase == "claim":
            record["claim_prepare_digest"] = digest(row["prepare"])
            record["claim_digest"] = digest(projection)
            record["claim_projection"] = projection
        if phase == "finish":
            record["finish"] = final_evidence
        self._store.write(self.job.rid, record, "ledger.confirmed", validate=commit_guard)
        self.confirmation_digest = digest(record)
        valid_at_commit()  # a late acknowledgment cannot issue a live confirmation

    def projection(self, gate):
        row = self.row()
        require(row and row["confirmed"] and row["projection"][4] == gate
                and digest(row) == self.confirmation_digest, "missing_commit_proof")
        return proof(row["projection"])


class Actuator:
    def __init__(self, store, job, port, mediator):
        self._store, self.job, self.port, self.mediator = store, job, port, mediator

    @staticmethod
    def status(read, rid):
        return read(rid, {})

    def log(self):
        return self._store.read(self.job.rid, {})

    def record(self, name, value, *, validate=None):
        log = self.log()
        require(name not in log, "already_spent")
        def unchanged():
            self.port.check_live()
            if validate is not None:
                validate()
            require(self.log() == log, "journal_changed")
        updated = {**log, name: value}
        self._store.write(self.job.rid, updated, "actuator." + name, file=True, validate=unchanged)
        require(self.log() == updated, "journal_changed")
        return digest(updated)

    def observe(self, context, challenge_peer, report_to_peer, expected_state, final):
        index = context["ordinal"] - 1 if context["phase"] == "submit" else 0
        if final:
            index = 3
        log = self.log()
        result = log.get(f"result{index}")
        require(not index or result, "predecessor_missing")
        head = digest(log) if log else BASELINE
        if final:
            head = digest(log["journal"])
        ready = dict(context=context, predecessor=index, result=result, journal_digest=head)
        preliminary = digest(context)
        packet = self.port.send("OBS_READY", "committer", preliminary, ready)
        challenge = challenge_peer(context, packet)
        body = self.port.receive(challenge, "committer", "OBS_CHALLENGE", preliminary, packet)
        require(body["ready_digest"] == frame_digest(packet), "wrong_ready")
        origin = log.get("result1") if index in (1, 2) else None
        report = self.mediator.sample(body["ready_digest"], origin, final)
        reply = self.port.send("OBS_REPORT", "committer", preliminary, report, challenge)
        report_to_peer(reply, expected_state)
        return observation_gate(context, expected_state, ready, report), report

    def witnesses(self, gate, commit_proof, read_proof):
        query = dict(gate_digest=gate)
        written = exchange(self.port, "committer", gate, "PROVE_COMMIT", query, "COMMIT_PROOF", commit_proof)
        observed = exchange(self.port, "reader", gate, "READ_CHALLENGE", query, "READ_PROOF", read_proof)
        projection = written["projection"]
        require(written == observed and written["store_identity"] == LEDGER_ID
                and digest(projection) == written["projection_digest"]
                and projection[:5] == [INSTALL, self.job.rid, request_fingerprint(self.job.decision),
                                        self.job.journal, gate] and projection[9], "witness_mismatch")
        return projection

    def finish_query(self, claim_digest):
        return dict(self.job.identity, job_digest=self.job.binding,
                    final_journal_digest=digest(self.log()["journal"]), claim_projection_digest=claim_digest)

    def seal(self):
        log = self.log()
        results = [log[f"result{i}"] for i in range(1, 4)]
        require(all(log[f"handoff{i}"] for i in range(1, 4)), "unknown_handoff")
        self.mediator.inspect_before(digest(expected_view(3, None)))
        receipts = [log[f"receipt{i}"] for i in range(1, 4)]
        require(valid_receipts(receipts, results), "wrong_verifier")
        quiescence = quiescence_digest(receipts, digest(expected_view(3, None)))
        journal = dict(prepare_digest=digest(log["prepare"]), receipts=receipts, job=self.job.binding, journal_id=self.job.journal, results=results,
                       quiescence=quiescence, claim=log["claim"]["digest"],
                       transport=transport_digest(log), incarnation=PINNED_INCARNATION)
        self.record("journal", journal)
        return dict(outcome="completed", quiescence_digest=journal["quiescence"])


class Executor:
    """The request endpoint can only propose an ID."""
    def __init__(self, port):
        self._send = port.send

    def propose(self, job):
        return self._send("PROPOSE", "committer", job.binding, {"request_id": job.rid})


class _Run:
    """Trusted fixture wiring for one supervised job. Requests never receive this object."""
    def __init__(self, job, clock, owner, ordering, ledger, reader, journal, lifecycle, handle, mediator, ports, pin,
                 check_transition):
        self.job, self.clock = job, clock.view()
        self._before = lambda label: clock.point("before." + label)
        self._spent = lambda label: clock.point("spent." + label)
        self._client_ack = lambda: clock.point("client.ack")
        self._actuator_lock = lambda: ordering.shared("actuator")
        self._committer_lock = lambda: ordering.shared("committer")
        self._check_lineage = lambda: lifecycle.check(handle)
        self._owner_session = lambda phase, gate: OwnerSession(ports["owner"], owner, job, phase, gate, pin)
        self.ports = ports
        self.pin = pin
        self._check_transition = check_transition
        self.committer = Committer(ledger, job, self.ports["committer"], clock.view(), pin, check_transition)
        self.read_head = lambda: reader.status(job.rid)
        self.commit_proof = proof_handler(ports["committer"], "PROVE_COMMIT", "COMMIT_PROOF",
                                          self.committer.projection)
        self.read_proof = proof_handler(ports["reader"], "READ_CHALLENGE", "READ_PROOF",
                                        lambda gate: reader.projection(job.rid, gate))
        self.mediator = mediator
        self.actuator = Actuator(journal, job, ports["actuator"], mediator)

    def gate(self, phase, ordinal=0, final=None):
        job, act, writer = self.job, self.actuator, self.committer
        label = VERBS[ordinal - 1] if ordinal else phase
        self._before(label)
        self._check_lineage()
        self._check_transition(phase)
        for port in self.ports.values():
            port.check_live()
        deadline = self.clock.now + 20
        context = step_context(job, phase, ordinal, self.clock.nonce())
        expected = {"prepare": "absent", "claim": "approved", "submit": "started", "finish": "started"}[phase]
        previous = self.read_head()
        if phase != "prepare":
            steps = {"claim": 1, "submit": ordinal + 1, "finish": 5}[phase]
            require(history_matches(previous, act.log(), job, self.pin, steps, reserved=True),
                    "finish_publication" if phase == "finish" else "predecessor_changed")
        else:
            require(not previous and not act.log(), "predecessor_changed")
        writer.predecessor_digest = digest(previous)
        gate, report = act.observe(context, writer.challenge, writer.observe, expected, final)
        with self._actuator_lock():
            if phase == "finish":
                return self.finish(gate, report, deadline)
            with self._committer_lock():
                session = self._owner_session(phase, gate)
                act_owner = session.client("actuator")
                ready = act_owner.ready(act.port)
                writer.transition(phase, ordinal, gate, session.client("committer"), deadline)
                projection = act.witnesses(gate, self.commit_proof, self.read_proof)
            new_state = "approved" if phase == "prepare" else "started"
            require(projection[5:7] == [expected, new_state] and projection[8] == ready["owner_sequence"]
                    and ready["decision_digest"] == job.identity["decision_digest"], "transition_mismatch")
            payload = dict(snapshot_handle=ready["snapshot_handle"], projection_digest=digest(projection))
            ack = act_owner.ack(act.port, "USE_CHALLENGE", payload)
            require(ack == dict(payload, owner_sequence=projection[8], decision_digest=job.identity["decision_digest"]),
                    "use_refused")
            require(self.clock.now < min(deadline, report["until_ms"]) and self.clock.utc() < job.decision.expires, "gate_expired")
            if phase == "prepare":
                act.record("prepare", prepare_witness(self.pin, projection), validate=lambda: self._check_transition(phase))
            if phase == "claim":
                binding = claim_binding(job, ready)
                require(projection[-1] == binding, "claim_mismatch")
                act.record("claim", dict(binding=binding, digest=digest(projection),
                                         prepare_digest=digest(act.log()["prepare"])))
            if phase != "submit":
                return
            operand = report["observed_id"]
            spend = dict(key=[INSTALL, job.rid, "submit", ordinal], entry=context["entry_digest"],
                         operand=operand, image=PAIR[1], gate=gate)
            spent_head = act.record(f"spend{ordinal}", spend)
            def check_evidence():
                require(digest(self.read_head()) == writer.confirmation_digest
                        and digest(act.log()) == spent_head, "predecessor_changed")
            self._spent(label)
            key = self.mediator.send(job, ordinal, operand, report, deadline, check_evidence)
            act.record(f"handoff{ordinal}", True)
        # No ordering lock or SQLite transaction during daemon work.
        receipt = self.mediator.await_result(key)
        entry = plan_entry(ordinal)
        require(receipt["image"] == entry["image"] and receipt["role"] == entry["role"]
                and receipt["verb"] == entry["verb"] and receipt["incarnation"] == entry["incarnation"]
                and receipt["confinement"] == digest(entry["confinement"]), "wrong_verifier")
        act.record(f"receipt{ordinal}", receipt)
        result = dict(ordinal=ordinal, entry_digest=context["entry_digest"],
                      confirmed_projection_digest=digest(projection), outcome="completed",
                      object_id=receipt["object_id"] if ordinal == 1 else None)
        act.record(f"result{ordinal}", result)

    def finish(self, gate, report, deadline):
        act, writer, job = self.actuator, self.committer, self.job
        claim = act.log()["claim"]
        query = act.finish_query(claim["digest"])
        with self._committer_lock():
            session = self._owner_session("finish", gate)
            writer_owner, act_owner = session.client("committer"), session.client("actuator")
            writer_delivery = writer_owner.finish_reply(writer.port, writer.finish_query())
            actuator_delivery = act_owner.finish_reply(act.port, query)
            writer.terminal(writer_owner, writer_delivery, deadline)
            aw = act_owner.receive_finish(act.port, query, claim["binding"], actuator_delivery)
            require(aw["disposition"] == "published", "finish_withdrawn")
            gate = digest([session.gate, digest(aw)])
            projection = act.witnesses(gate, self.commit_proof, self.read_proof)
            require(projection[5:7] == ["started", "completed"] and projection[8] == aw["store_seq"]
                    and self.clock.now < deadline, "unproven_completion")
        agreement = dict(job=job.binding, claim=claim["digest"], journal=query["final_journal_digest"],
                         finish=digest(aw), terminal=digest(projection), quiescence=report["finish_summary"]["quiescence_digest"],
                         incarnation=PINNED_INCARNATION)
        act.record("agreement", agreement, validate=lambda: self._check_transition("finish"))
        require(self.clock.now < deadline, "finish_timeout")
        self._check_transition("finish")
        self.mediator.interlock()
        self.mediator.close(digest(agreement))
        self._client_ack()


def transport_digest(log):
    return digest([(log[f"spend{i}"], log[f"handoff{i}"]) for i in (1, 2, 3)])


def verifier_receipts(object_id):
    return [dict(verb=verb, role="verifier", image=PAIR[1], object_id=object_id, incarnation=PINNED_INCARNATION,
                 confinement=digest(plan_entry(i)["confinement"])) for i, verb in enumerate(VERBS, 1)]


def quiescence_digest(receipts, fleet_digest):
    return digest(dict(terminal_receipts=receipts, final_fleet=fleet_digest))


def valid_receipts(receipts, results):
    object_id = results[0]["object_id"]
    if not isinstance(object_id, str) or len(object_id) != 64:
        return False
    return receipts == verifier_receipts(object_id)


def operation_matches(ordinal, log, rid, event):
    object_id = log["result1"]["object_id"]
    entry = digest(plan_entry(ordinal))
    operand = None if ordinal == 1 else object_id
    return (log[f"handoff{ordinal}"] is True and log[f"receipt{ordinal}"] == verifier_receipts(object_id)[ordinal - 1]
            and log[f"spend{ordinal}"] == dict(key=[INSTALL, rid, "submit", ordinal], entry=entry,
                                              operand=operand, image=PAIR[1], gate=event[4])
            and log[f"result{ordinal}"] == dict(ordinal=ordinal, entry_digest=entry,
                confirmed_projection_digest=digest(event), outcome="completed", object_id=object_id if ordinal == 1 else None))


def history_matches(row, log, job, pin, steps, *, reserved=False, terminal=False):
    """Validate each committed pair against an independent actuator witness."""
    try:
        return _history_matches(row, log, job, pin, steps, reserved, terminal)
    except (KeyError, IndexError, TypeError, AttributeError, ValueError):
        return False


def _history_matches(row, log, job, pin, steps, reserved, terminal):
    fields = {"state", "event", "owner_sequence", "claim", "ordinal", "origin", "projection",
              "confirmed", "events", "prepare"}
    witnesses = {"prepare"}
    if reserved:
        witnesses.add("reservation")
        if log["reservation"] != job.binding:
            return False
    if steps >= 2:
        fields.update(("claim_projection", "claim_digest", "claim_prepare_digest"))
        witnesses.add("claim")
    elif row["claim"] is not None:
        return False
    for ordinal in range(1, steps - 1):
        witnesses.update(f"{kind}{ordinal}" for kind in ("spend", "handoff", "receipt", "result"))
    if steps == 5:
        witnesses.add("journal")
    if terminal:
        fields.add("finish")
        witnesses.add("agreement")
    origin = log["result1"] if steps >= 4 and not terminal else None
    if set(log) != witnesses or set(row) != fields or row["origin"] != origin:
        return False
    events = row["events"]
    if len(events) != 2 * steps + int(terminal) or row["ordinal"] != max(0, steps - 2):
        return False
    rid = job.rid
    identity = [INSTALL, rid, request_fingerprint(job.decision), job.journal]
    transitions = [("absent", "approved"), ("approved", "started")] + [("started", "started")] * 3
    previous_seq = pin["publication_seq"]
    for i, (old, new) in enumerate(transitions[:steps]):
        pending, confirmed = events[2 * i:2 * i + 2]
        if (confirmed[:4] != identity or confirmed[5:8] != [old, new, 2 * i + 2]
                or type(confirmed[8]) is not int or confirmed[8] < previous_seq or confirmed[9] is not True
                or len(confirmed) != (11 if i == 1 else 10)
                or digest(pending) != digest([*confirmed[:7], 2 * i + 1, confirmed[8], False, *confirmed[10:]])):
            return False
        if i == 0:
            witness = prepare_witness(pin, confirmed)
            if row["prepare"] != witness or log["prepare"] != witness:
                return False
        elif i == 1:
            binding = row["claim"]
            expected = dict(pin, job_digest=job.binding, journal_id=job.journal, disposition="published", cutoff_seq=confirmed[8])
            if (binding != expected or confirmed[-1] != binding or row["claim_projection"] != confirmed
                    or row["claim_digest"] != digest(confirmed) or row["claim_prepare_digest"] != digest(log["prepare"])
                    or log["claim"] != dict(binding=binding, digest=digest(confirmed), prepare_digest=digest(log["prepare"]))):
                return False
        else:
            if not operation_matches(i - 1, log, rid, confirmed):
                return False
        previous_seq = confirmed[8]
    head = events[-1]
    if terminal and (len(head) != 10 or head[:4] != identity or head[5:8] != ["started", "completed", 11]
                     or head[8] < previous_seq or head[9] is not True or row["origin"] is not None):
        return False
    return (digest(row["projection"]) == digest(head) and row["event"] == head[7] and row["owner_sequence"] == head[8]
            and row["state"] == head[6] and row["confirmed"] is True)


def completion_matches(rid, row, log, outside, publication, job):
    """Rebuild the signed identity, legal history, observed operations and closure."""
    if not job or job.rid != rid or not publication:
        return False
    pin = publication_pin(job.decision, publication)
    if not history_matches(row, log, job, pin, 5, reserved=True, terminal=True):
        return False
    claim = row["claim_projection"]
    binding = row["claim"]
    claim_hash = digest(claim)
    ready = dict(publication, disposition="published", owner_sequence=claim[8])
    if binding != claim_binding(job, ready):
        return False
    journal = log["journal"]
    journal_hash = digest(journal)
    evidence = row["finish"]
    high = evidence["store_seq"]
    expected_query = dict(job.identity, job_digest=job.binding, claim_projection_digest=claim_hash,
                          final_journal_digest=journal_hash)
    if (evidence["query"] != expected_query or evidence["store_identity"] != STORE_ID
            or evidence["disposition"] != "published" or evidence["publication_seq"] != binding["publication_seq"]
            or evidence["request_seq"] != binding["publication_seq"] or high != row["owner_sequence"]
            or publication["owner_sequence"] < high):
        return False
    if publication["disposition"] != "published":
        if publication["disposition"] != "revoked" or publication["request_seq"] <= high:
            return False
    results = [log[f"result{i}"] for i in range(1, 4)]
    receipts = [log[f"receipt{i}"] for i in range(1, 4)]
    if (journal["incarnation"] != PINNED_INCARNATION or journal["prepare_digest"] != digest(log["prepare"])
            or journal["claim"] != claim_hash or journal["transport"] != transport_digest(log)
            or journal["job"] != job.binding or log["reservation"] != job.binding
            or journal["journal_id"] != job.journal or journal["quiescence"] != quiescence_digest(receipts, digest(expected_view(3, None)))
            or journal["results"] != results or journal["receipts"] != receipts or not valid_receipts(receipts, results)):
        return False
    agreement = dict(job=job.binding, claim=claim_hash, journal=journal_hash, finish=digest(evidence),
                     terminal=digest(row["projection"]), quiescence=journal["quiescence"], incarnation=PINNED_INCARNATION)
    return log["agreement"] == agreement and outside == dict(job=job.binding, closure=digest(agreement))


def effective_status(rid, row, log, outside, publication, job):
    if row.get("state") == "completed" and row.get("confirmed"):
        return "completed" if completion_matches(rid, row, log, outside, publication, job) else "held"
    if not row and not log and not outside:
        return "absent"
    if row.get("state") == "approved" and set(log) == {"prepare"} and not outside and publication:
        decision = signed_fixture(rid)
        pin = publication_pin(decision, publication)
        if (history_matches(row, log, Job(decision, ""), pin, 1) and row["owner_sequence"] <= publication["owner_sequence"]
                and (publication["disposition"] == "published" or row["owner_sequence"] < publication["request_seq"])):
            return "approved"
    return "held"



@dataclass(frozen=True)
class RequestClient:
    """The public request interface. Test setup and scheduling stay with Simulation."""
    status: object
    prepare: object
    execute: object


class Simulation:
    """Administrator/test harness. Owns fixtures and the oracle, never an executor API."""
    def __init__(self):
        self.clock = Scheduler()
        self.ordering = Ordering()
        self.approvals, self.ledger, self.journal = (Store(self.clock) for _ in range(3))
        self.owner = ApprovalOwner(self.approvals, self.clock.view(), self.ordering.exclusive,
                                   lambda: self.ordering.holders == {"actuator", "committer"})
        self.outside = Store(self.clock)
        self.daemon = FakeDaemon(PAIR)
        self._daemon_pin = self.daemon.incarnation
        installed = self.daemon
        self.lifecycle = Lifecycle(self.outside, self.clock.utc,
                                   lambda: self.daemon is installed and installed.pinned(self._daemon_pin))
        self.handle = self.lifecycle.handle
        self.switch = Switch(self.clock)
        self.reader = LedgerReader(self.ledger.read)
        self.busy = False
        self.requests = RequestClient(lambda rid: self.status(rid), lambda decision: self.prepare(decision),
                                      lambda decision: self.execute(decision))

    def status(self, rid):
        try:
            self.lifecycle.check(self.handle)
        except Refused:
            return "held"
        try:
            grant = self.lifecycle.selected(rid)
            job = Job(signed_fixture(rid), grant["launch"]) if grant else None
            if grant and (job.identity != grant["identity"] or job.binding != grant["job"]):
                return "held"
            row = self.reader.status(rid)
            if row.get("state") == "completed":
                self.lifecycle.check_daemon()
            return effective_status(rid, row, Actuator.status(self.journal.read, rid),
                                    self.lifecycle.status(rid), self.owner.status(rid), job)
        except (Refused, AttributeError, KeyError, IndexError, TypeError, ValueError):
            return "held"  # malformed durable projections cannot prove completion

    def _check_target(self, rid):
        # The caller validates its own predecessor or replays its own status.
        # Every other request must have coherent evidence that leaves the slot free.
        for other in (A, B):
            if other != rid and self.status(other) not in ("absent", "approved", "completed"):
                raise Refused("target_blocked")

    def authorize(self, decision):
        """Independent outside operator action. Neither Prepare nor Execute calls this."""
        validate(decision)
        self.lifecycle.grant(Job(decision, self.lifecycle.next_launch()))

    def replace_daemon(self, identity):
        """Driver intervention. An accepted request stays with its original process."""
        self.daemon.retire()
        self.daemon = FakeDaemon(PAIR, identity)

    def stop_peer(self, role):
        self.switch.stop(role)
        if role in self.ordering.holders:
            self.ordering.stopped.add(role)

    def kill_peer(self, role):
        self.switch.instances.pop(role, None)
        self.ordering.release(role)

    @contextmanager
    def _job(self, job, *, effect):
        require(not self.busy and not self.ordering.stopped, "target_busy")
        self.lifecycle.check(self.handle)
        self.busy = True
        try:
            switch, handle = self.switch, self.handle
            ports = {role: switch.register(role) for role in ("executor", "committer")}
            proposal = Executor(ports["executor"]).propose(job)
            request = ports["committer"].receive(proposal, "executor", "PROPOSE", job.binding)
            require(request == {"request_id": job.rid}, "request_mismatch")
            pin = publication_pin(job.decision, self.owner.status(job.rid))
            self._check_target(job.rid)
            attach = self.lifecycle.admit(handle, job) if effect else None
            ports.update({r: switch.register(r) for r in ("actuator", "owner", "reader")})

            def interlock():
                self.lifecycle.admitted(handle, job.rid, job.binding)
                self._check_target(job.rid)
                for port in ports.values():
                    port.check_live()

            def check_transition(phase):
                self._check_target(job.rid)
                if phase in ("prepare", "finish"):
                    self.lifecycle.check_daemon()

            if effect:
                self.clock.point("supervisor.before_attach")
                interlock()
                close = attach(ports["actuator"].instance)
                endpoint = self.daemon.connect(lambda: self.daemon, self._daemon_pin)
                notify = self.clock.point
                barriers = TransportBarriers(lambda: notify("transport.partial"),
                                             lambda deliver: notify("transport.last_byte", deliver),
                                             lambda: notify("daemon.before_accept"),
                                             lambda: notify("daemon.accepted"),
                                             lambda: notify("daemon.completed"))
                mediator = Mediator(endpoint, self.clock.view(), barriers, interlock,
                                    lambda: self.lifecycle.live_grant(handle, job),
                                    ports["actuator"].check_live, close)
                self.clock.point("supervisor.attached")
            else:
                def inspect():
                    self.lifecycle.check_daemon()
                    return self.daemon.inspect()
                mediator = Inspector(inspect, self.clock.view())
            yield _Run(job, self.clock, self.owner, self.ordering, self.ledger, self.reader,
                      self.journal, self.lifecycle, handle, mediator, ports, pin, check_transition)
        finally:
            switch.instances.clear()
            self.busy = False

    def prepare(self, decision):
        validate(decision)
        job = Job(decision, self.clock.nonce())
        status = self.status(job.rid)
        if status == "approved":
            return job.journal
        require(status == "absent", "status_only")
        self._check_target(job.rid)
        with self._job(job, effect=False) as run:
            run.gate("prepare")
            self.lifecycle.check_daemon()
            require(self.status(job.rid) == "approved", "prepare_unproven")
            return job.journal

    def execute(self, decision):
        validate(decision)
        self.lifecycle.check(self.handle)
        status = self.status(decision.request_id)
        if status in ("held", "completed"):
            return status
        require(not self.busy, "target_busy")
        self._check_target(decision.request_id)
        require(status == "approved", "prepare_required")
        job = Job(decision, self.lifecycle.selected_launch(self.handle, decision.request_id))
        with self._job(job, effect=True) as run:
            run.actuator.record("reservation", job.binding)
            run.gate("claim")
            for ordinal in range(1, 4):
                run.gate("submit", ordinal)
            run.gate("finish", final=run.actuator.seal())
            return self.status(job.rid)

    def guest_image(self):
        return tuple(s.snapshot() for s in (self.approvals, self.ledger, self.journal))

    def restart(self):
        require(not self.busy and not self.ordering.holders and not self.ordering.writing, "job_live")
        for store in (self.approvals, self.ledger, self.journal):
            store.restore(store.snapshot())
        self.switch.instances.clear()
        self.switch = Switch(self.clock)
        self.ordering = Ordering()
        self.owner = ApprovalOwner(self.approvals, self.clock.view(), self.ordering.exclusive,
                                   lambda: self.ordering.holders == {"actuator", "committer"})
        Committer.recover(self.ledger)
        self.clock.point("restart")

    def restore_copy(self, image):
        # The substrate denies scheduling even an already-authorized RAM image.
        self.lifecycle.retire()
        self.ordering.waiters.clear()
        for store, contents in zip((self.approvals, self.ledger, self.journal), image):
            store.restore(contents)
        self.handle = object()
        self.switch.instances.clear()
        self.switch = Switch(self.clock)
