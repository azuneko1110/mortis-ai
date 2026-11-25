"""One full, no-op, synthetic Phase C preflight. Only Simulation is a test driver."""
from contextlib import contextmanager
from dataclasses import asdict, dataclass

from .c31_simulation import (FakeDaemon, Lifecycle, Ordering, Refused, Scheduler,
                             Store, Switch, digest, exchange, frame_digest, handler, require)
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
    return dict(ordinal=ordinal, phase="submit", verb=VERBS[ordinal - 1], image=PAIR[1], role="verifier", predecessor=ordinal - 1,
                operands_digest=digest([PAIR[1], "absent" if ordinal == 1 else "result-of-create"]),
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
        return digest(dict(self.identity, daemon_id="fixture-daemon", incarnation="fixture-daemon-1",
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


class ApprovalOwner:
    def __init__(self, store, clock, ordering):
        self._store = store
        self.clock = clock
        self.ordering = ordering
        self.pending = set()

    def publish(self, decision):
        validate(decision)
        return self._change(decision, "published")

    def revoke(self, rid):
        return self._change(signed_fixture(rid), "revoked")

    def _change(self, decision, action):
        rid = decision.request_id
        require(rid not in self.pending, "approval_change_pending")

        def history():
            changes = self._store.read("changes", [])
            previous = [r[1] for r in changes if r[0] == rid]
            require(previous == ([] if action == "published" else ["published"]), "invalid_approval_change")
            return changes

        history()  # refuse an invalid queued operation directly to its requester
        self.pending.add(rid)

        def write():
            try:
                changes = history()  # authoritative read under the exclusive lock
                changes.append((rid, action, decision_digest(decision)))
                self._store.write("changes", changes, "owner." + action)
            finally:
                self.pending.discard(rid)

        return self.ordering.exclusive(write)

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
        return dict(store_identity=STORE_ID, decision_digest=decision, owner_sequence=len(changes),
                    publication_seq=pub, request_seq=latest, disposition=disposition)

    def snapshot(self, job):
        publication = self.status(job.rid)
        require(publication and publication["decision_digest"] == job.identity["decision_digest"],
                "approval_missing")
        return dict(publication, snapshot_handle=self.clock.nonce())


class OwnerSession:
    """One snapshot joined by both peers; two direct replies even for evidence-only finish."""
    def __init__(self, port, owner, job, phase, gate):
        self.port, self.job, self.phase, self.gate = port, job, phase, gate
        self.clock = owner.clock
        require(owner.ordering.holders == {"actuator", "committer"}, "lock_ownership")
        self._snapshot = owner.snapshot(job)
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
                role="verifier" if object_id else None, safe_spec=True, schema_matches=True, idle=True)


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


class Mediator(Inspector):
    def __init__(self, daemon, clock, interlock, live, close):
        super().__init__(daemon.inspect, clock)
        self._daemon, self.interlock = daemon, interlock
        self.live, self.close = live, close

    def send(self, job, ordinal, operand, report, deadline):
        key = (INSTALL, job.rid, "submit", ordinal)
        def check():
            self.interlock()
            require(self.clock.now < min(deadline, report["until_ms"]) and self.clock.utc() < job.decision.expires,
                    "expired_cutoff")
            self.inspect_before(report["fleet_digest"])
        check()
        self._daemon.attempt(key)
        self.clock.point("transport.partial")
        check()
        sent = False
        def deliver():
            nonlocal sent
            self.interlock()
            require(not sent and self.clock.now < min(deadline, report["until_ms"])
                    and self.clock.utc() < job.decision.expires, "handoff_timeout")
            entry = plan_entry(ordinal)
            sent = True
            self._daemon.handoff(key, entry["verb"], operand, entry["image"], entry["role"])
        self.clock.point("transport.last_byte", deliver)
        deliver()
        return key

    def await_result(self, key):
        self.clock.point("daemon.before_accept")
        self.live()
        self._daemon.accept(key)
        self.clock.point("daemon.accepted")
        self.live()
        result = self._daemon.complete(key)
        self.clock.point("daemon.completed")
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
    def __init__(self, store, job, port, clock):
        self._store, self.job, self.port, self.clock = store, job, port, clock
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
            if row["state"] == "started":
                previous = row["projection"]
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
        old = row.get("state", "absent")
        previous = row.get("ordinal", 0)
        states = {"prepare": ("absent", "approved"), "claim": ("approved", "started"),
                  "submit": ("started", "started"), "finish": ("started", "completed")}
        required, new = states[phase]
        require(old == required and (not row or row["confirmed"]), "illegal_transition")
        if phase == "submit":
            require(ordinal == previous + 1 and ordinal in (1, 2, 3), "wrong_ordinal")
        if phase == "claim":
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
        require(seq >= row.get("owner_sequence", 0), "owner_regressed")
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
            require(report["sampled_ms"] <= self.clock.now < min(report["until_ms"], deadline), "gate_expired")
            if phase != "finish":
                require(self.clock.utc() < self.job.decision.expires, "approval_expired")

        if phase != "finish":
            pending = projection[:]
            pending[9] = False
            record["events"].append(pending)
            record["projection"] = pending
            self._store.write(self.job.rid, record, "ledger.pending", validate=valid_at_commit)
            valid_at_commit()
            payload = dict(snapshot_handle=ready["snapshot_handle"], pending_event_sequence=seqno)
            ack = session.ack(self.port, "COMMIT_CHALLENGE", payload)
            require(ack == dict(payload, owner_sequence=seq), "wrong_commit_ack")
        if phase != "finish":
            record["event"] += 1
            projection[7] = record["event"]
        record.update(confirmed=True, projection=projection)
        record["events"].append(projection)
        if phase == "claim":
            record["claim_digest"] = digest(projection)
            record["claim_projection"] = projection
        if phase == "finish":
            record["finish"] = final_evidence
        self._store.write(self.job.rid, record, "ledger.confirmed", validate=valid_at_commit)
        valid_at_commit()  # a late acknowledgment cannot issue a live confirmation

    def projection(self, gate):
        row = self.row()
        require(row and row["confirmed"] and row["projection"][4] == gate, "missing_commit_proof")
        return proof(row["projection"])


class Actuator:
    def __init__(self, store, job, clock, port, mediator):
        self._store, self.job, self.clock, self.port, self.mediator = store, job, clock, port, mediator

    @staticmethod
    def status(read, rid):
        return read(rid, {})

    def log(self):
        return self._store.read(self.job.rid, {})

    def record(self, name, value):
        log = self.log()
        require(name not in log, "already_spent")
        log[name] = value
        self._store.write(self.job.rid, log, "actuator." + name, file=True, validate=self.port.check_live)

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
        journal = dict(receipts=receipts, job=self.job.binding, journal_id=self.job.journal, results=results,
                       quiescence=quiescence, claim=log["claim"]["digest"],
                       transport=transport_digest(log))
        self.record("journal", journal)
        return dict(outcome="completed", quiescence_digest=journal["quiescence"])


class Executor:
    """The request endpoint can only propose an ID."""
    def __init__(self, port):
        self.port = port

    def propose(self, job):
        return self.port.send("PROPOSE", "committer", job.binding, {"request_id": job.rid})


class Run:
    """Trusted fixture wiring for one supervised job. Requests never receive this object."""
    def __init__(self, job, clock, owner, ordering, ledger, reader, journal, lifecycle, handle, mediator, ports):
        self.job, self.clock, self.owner, self.ordering = job, clock, owner, ordering
        self.lifecycle, self.handle = lifecycle, handle
        self.ports = ports
        self.committer = Committer(ledger, job, self.ports["committer"], clock)
        self.commit_proof = proof_handler(ports["committer"], "PROVE_COMMIT", "COMMIT_PROOF",
                                          self.committer.projection)
        self.read_proof = proof_handler(ports["reader"], "READ_CHALLENGE", "READ_PROOF",
                                        lambda gate: reader.projection(job.rid, gate))
        self.mediator = mediator
        self.actuator = Actuator(journal, job, clock, ports["actuator"], mediator)

    def gate(self, phase, ordinal=0, final=None):
        job, act, writer = self.job, self.actuator, self.committer
        label = VERBS[ordinal - 1] if ordinal else phase
        self.clock.point("before." + label)
        self.lifecycle.check(self.handle)
        for port in self.ports.values():
            port.check_live()
        deadline = self.clock.now + 20
        context = step_context(job, phase, ordinal, self.clock.nonce())
        expected = {"prepare": "absent", "claim": "approved", "submit": "started", "finish": "started"}[phase]
        gate, report = act.observe(context, writer.challenge, writer.observe, expected, final)
        with self.ordering.shared("actuator"):
            if phase == "finish":
                return self.finish(gate, report, deadline)
            with self.ordering.shared("committer"):
                session = OwnerSession(self.ports["owner"], self.owner, job, phase, gate)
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
            if phase == "claim":
                binding = claim_binding(job, ready)
                require(projection[-1] == binding, "claim_mismatch")
                act.record("claim", dict(binding=binding, digest=digest(projection)))
            if phase != "submit":
                return
            operand = report["observed_id"]
            act.record(f"spend{ordinal}", dict(key=[INSTALL, job.rid, "submit", ordinal],
                                               entry=context["entry_digest"], operand=operand, image=PAIR[1], gate=gate))
            self.clock.point("spent." + label)
            key = self.mediator.send(job, ordinal, operand, report, deadline)
            act.record(f"handoff{ordinal}", True)
        # No ordering lock or SQLite transaction during daemon work.
        receipt = self.mediator.await_result(key)
        entry = plan_entry(ordinal)
        require(receipt["image"] == entry["image"] and receipt["role"] == entry["role"]
                and receipt["verb"] == entry["verb"], "wrong_verifier")
        act.record(f"receipt{ordinal}", receipt)
        result = dict(ordinal=ordinal, entry_digest=context["entry_digest"],
                      confirmed_projection_digest=digest(projection), outcome="completed",
                      object_id=receipt["object_id"] if ordinal == 1 else None)
        act.record(f"result{ordinal}", result)

    def finish(self, gate, report, deadline):
        act, writer, job = self.actuator, self.committer, self.job
        claim = act.log()["claim"]
        query = act.finish_query(claim["digest"])
        with self.ordering.shared("committer"):
            session = OwnerSession(self.ports["owner"], self.owner, job, "finish", gate)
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
                         finish=digest(aw), terminal=digest(projection), quiescence=report["finish_summary"]["quiescence_digest"])
        act.record("agreement", agreement)
        require(self.clock.now < deadline, "finish_timeout")
        self.mediator.interlock()
        self.mediator.close(digest(agreement))
        self.clock.point("client.ack")


def transport_digest(log):
    return digest([(log[f"spend{i}"], log[f"handoff{i}"]) for i in (1, 2, 3)])


def verifier_receipts(object_id):
    return [dict(verb=verb, role="verifier", image=PAIR[1], object_id=object_id) for verb in VERBS]


def quiescence_digest(receipts, fleet_digest):
    return digest(dict(terminal_receipts=receipts, final_fleet=fleet_digest))


def valid_receipts(receipts, results):
    object_id = results[0]["object_id"]
    if not isinstance(object_id, str) or len(object_id) != 64:
        return False
    return receipts == verifier_receipts(object_id)


def terminal_chain(row, job):
    """Compare the complete fixed plan with the current head and its ordered history."""
    events = row["events"]
    if len(events) != 11 or row["ordinal"] != 3 or row["origin"] is not None:
        return False
    identity = [INSTALL, job.rid, request_fingerprint(job.decision), job.journal]
    transitions = [("absent", "approved"), ("approved", "started")] + [("started", "started")] * 3
    previous_seq = 0
    for i, (old, new) in enumerate(transitions):
        pending, confirmed = events[2 * i:2 * i + 2]
        if (confirmed[:4] != identity or confirmed[5:8] != [old, new, 2 * i + 2]
                or confirmed[8] < previous_seq or confirmed[9] is not True
                or len(confirmed) != (11 if i == 1 else 10)
                or pending != [*confirmed[:7], 2 * i + 1, confirmed[8], False, *confirmed[10:]]):
            return False
        previous_seq = confirmed[8]
    terminal = events[-1]
    return (row["projection"] == terminal and len(terminal) == 10 and terminal[:4] == identity
            and terminal[5:] == ["started", "completed", 11, row["owner_sequence"], True]
            and row["event"] == terminal[7] and terminal[8] >= previous_seq
            and row["claim_projection"] == events[3] and row["state"] == "completed" and row["confirmed"] is True)


def completion_matches(rid, row, log, outside, publication, job):
    """Rebuild the signed identity, legal history, observed operations and closure."""
    if not job or job.rid != rid or not terminal_chain(row, job):
        return False
    claim = row["claim_projection"]
    binding = row["claim"]
    claim_hash = digest(claim)
    if not publication:
        return False
    ready = dict(publication, disposition="published", owner_sequence=claim[8])
    if (binding != claim_binding(job, ready) or claim[-1] != binding
            or log["claim"] != dict(binding=binding, digest=claim_hash) or row["claim_digest"] != claim_hash):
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
    keys = {"claim", "reservation", "journal", "agreement"}
    keys.update(f"{kind}{i}" for kind in ("spend", "handoff", "receipt", "result") for i in range(1, 4))
    if set(log) != keys:
        return False
    results = [log[f"result{i}"] for i in range(1, 4)]
    receipts = [log[f"receipt{i}"] for i in range(1, 4)]
    if (journal["claim"] != claim_hash or journal["transport"] != transport_digest(log)
            or journal["job"] != job.binding or log["reservation"] != job.binding
            or journal["journal_id"] != job.journal or journal["quiescence"] != quiescence_digest(receipts, digest(expected_view(3, None)))
            or journal["results"] != results or journal["receipts"] != receipts or not valid_receipts(receipts, results)):
        return False
    for i, result in enumerate(results, 1):
        event = row["events"][2 * i + 3]
        entry = digest(plan_entry(i))
        operand = None if i == 1 else receipts[0]["object_id"]
        if (result != dict(ordinal=i, entry_digest=entry, confirmed_projection_digest=digest(event),
                           outcome="completed", object_id=receipts[0]["object_id"] if i == 1 else None)
                or log[f"handoff{i}"] is not True
                or log[f"spend{i}"] != dict(key=[INSTALL, rid, "submit", i], entry=entry,
                                           operand=operand, image=PAIR[1], gate=event[4])):
            return False
    agreement = dict(job=job.binding, claim=claim_hash, journal=journal_hash, finish=digest(evidence),
                     terminal=digest(row["projection"]), quiescence=journal["quiescence"])
    return log["agreement"] == agreement and outside == dict(job=job.binding, closure=digest(agreement))


def effective_status(rid, row, log, outside, publication, job):
    if row.get("state") == "completed" and row.get("confirmed"):
        return "completed" if completion_matches(rid, row, log, outside, publication, job) else "held"
    if log or outside or (row and (row["state"] != "approved" or not row["confirmed"])):
        return "held"
    return row.get("state", "absent")


class Simulation:
    """Administrator/test harness. Owns fixtures and the oracle, never an executor API."""
    def __init__(self):
        self.clock = Scheduler()
        self.ordering = Ordering()
        self.approvals, self.ledger, self.journal = (Store(self.clock) for _ in range(3))
        self.owner = ApprovalOwner(self.approvals, self.clock, self.ordering)
        self.lifecycle = Lifecycle(self.clock)
        self.handle = self.lifecycle.handle
        self.daemon = FakeDaemon(PAIR)
        self.switch = Switch(self.clock)
        self.reader = LedgerReader(self.ledger.read)
        self.busy = False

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
            return effective_status(rid, self.reader.status(rid), Actuator.status(self.journal.read, rid),
                                    self.lifecycle.status(rid), self.owner.status(rid), job)
        except (Refused, AttributeError, KeyError, IndexError, TypeError, ValueError):
            return "held"  # malformed durable projections cannot prove completion

    def _check_target(self):
        for other in (A, B):
            if self.status(other) == "held":
                raise Refused("target_blocked")

    def authorize(self, decision):
        """Independent outside operator action. Neither Prepare nor Execute calls this."""
        validate(decision)
        self.lifecycle.grant(Job(decision, self.lifecycle.next_launch()))

    def stop_peer(self, role):
        self.switch.stop(role)
        if role in self.ordering.holders:
            self.ordering.stopped.add(role)

    def kill_peer(self, role):
        self.switch.instances.pop(role, None)
        self.ordering.release(role)

    @contextmanager
    def job(self, job, *, effect):
        require(not self.busy and not self.ordering.stopped, "target_busy")
        self.lifecycle.check(self.handle)
        self.busy = True
        try:
            switch, handle = self.switch, self.handle
            ports = {role: switch.register(role) for role in ("executor", "committer")}
            proposal = Executor(ports["executor"]).propose(job)
            request = ports["committer"].receive(proposal, "executor", "PROPOSE", job.binding)
            require(request == {"request_id": job.rid}, "request_mismatch")
            attach = self.lifecycle.admit(handle, job) if effect else None
            ports.update({r: switch.register(r) for r in ("actuator", "owner", "reader")})

            def interlock():
                self.lifecycle.admitted(handle, job.rid, job.binding)
                for port in ports.values():
                    port.check_live()

            if effect:
                self.clock.point("supervisor.before_attach")
                interlock()
                close = attach(ports["actuator"].instance)
                mediator = Mediator(self.daemon, self.clock, interlock, ports["actuator"].check_live, close)
                self.clock.point("supervisor.attached")
            else:
                mediator = Inspector(self.daemon.inspect, self.clock)
            yield Run(job, self.clock, self.owner, self.ordering, self.ledger, self.reader,
                      self.journal, self.lifecycle, handle, mediator, ports)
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
        self._check_target()
        with self.job(job, effect=False) as run:
            run.gate("prepare")
            return job.journal

    def execute(self, decision):
        validate(decision)
        self.lifecycle.check(self.handle)
        status = self.status(decision.request_id)
        if status in ("held", "completed"):
            return status
        require(not self.busy, "target_busy")
        self._check_target()
        require(status == "approved", "prepare_required")
        job = Job(decision, self.lifecycle.selected_launch(self.handle, decision.request_id))
        with self.job(job, effect=True) as run:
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
        self.owner = ApprovalOwner(self.approvals, self.clock, self.ordering)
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
