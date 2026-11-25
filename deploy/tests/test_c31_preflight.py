"""Actor-visible C3.1 transcripts; only tests may inspect all four stores and daemon."""
from dataclasses import replace
import unittest

from deploy.automation import c31_preflight as c
from deploy.automation.c31_simulation import Interrupted, Packet, Refused, digest


class PreflightTests(unittest.TestCase):
    def setUp(self):
        self.reset()

    def reset(self, order=(c.A, c.B)):
        self.s = c.Simulation()
        self.a, self.b = map(c.signed_fixture, (c.A, c.B))
        for rid in order:
            self.s.owner.publish(c.signed_fixture(rid))
        for decision in (self.a, self.b):
            self.s.prepare(decision)
            self.s.authorize(decision)

    def counts(self, ordinal):
        entry = self.s.daemon.counts[(c.INSTALL, c.A, "submit", ordinal)]
        return tuple(entry[k] for k in ("attempt", "handoff", "accepted", "effect"))

    def check_hold(self, completed=0):
        self.s.restart()
        self.assertEqual(self.s.status(c.A), "held")
        self.assertEqual(self.s.execute(self.a), "held")
        with self.assertRaisesRegex(Refused, "target_blocked"):
            self.s.execute(self.b)
        self.assertEqual(self.s.reader.status(c.B)["state"], "approved")
        self.assertEqual(self.s.daemon.operations, list(c.VERBS[:completed]))
        self.assertEqual(self.s.daemon.configured, c.PAIR)
        self.assertEqual(self.s.daemon.running, c.PAIR)

    def success(self):
        self.assertEqual(self.s.execute(self.a), "completed")
        self.assertEqual(self.s.daemon.operations, ["create", "start", "remove"])
        self.assertEqual([self.counts(i) for i in (1, 2, 3)], [(1, 1, 1, 1)] * 3)
        self.assertEqual(self.s.daemon.configured, c.PAIR)
        self.assertEqual(self.s.daemon.running, c.PAIR)
        self.assertIsNone(self.s.daemon.verifier)
        self.assertEqual(self.s.status(c.B), "approved")
        log = self.s.journal.read(c.A)
        self.assertEqual(log["agreement"]["journal"], digest(log["journal"]))
        self.assertEqual(self.s.lifecycle.status(c.A)["closure"], digest(log["agreement"]))

    def test_positive_full_noop_and_readonly_replay(self):
        self.success()
        before = self.s.guest_image()
        self.s.restart()
        self.assertEqual(self.s.execute(self.a), "completed")
        self.assertEqual(before, self.s.guest_image())
        self.assertEqual(len(self.s.daemon.operations), 3)

    def test_claim_pins_original_publication_in_both_orders(self):
        for order, pub in [((c.A, c.B), 1), ((c.B, c.A), 2)]:
            with self.subTest(order=order):
                self.reset(order)
                self.success()
                claim = self.s.ledger.read(c.A)["claim"]
                self.assertEqual((claim["publication_seq"], claim["cutoff_seq"]), (pub, 2))
                self.assertEqual(self.s.journal.read(c.A)["claim"]["binding"], claim)

    def test_duplicate_prepare_and_first_claim(self):
        before = self.s.ledger.snapshot()
        self.assertEqual(self.s.prepare(self.a), self.s.prepare(self.a))
        self.assertEqual(before, self.s.ledger.snapshot())
        self.success()
        with self.assertRaisesRegex(Refused, "status_only"):
            self.s.prepare(self.a)

    def test_invalid_signature_and_profile(self):
        for decision in (replace(self.a, signature=self.b.signature), replace(self.a, mode="apply"),
                         replace(self.a, scope="backend"), replace(self.a, pair=("other", "pair"))):
            with self.subTest(decision=decision), self.assertRaisesRegex(Refused, "invalid_signature"):
                self.s.execute(decision)
        self.assertEqual(self.s.status(c.A), "approved")
        self.assertEqual(self.counts(1), (0, 0, 0, 0))

    def test_missing_publication(self):
        s = c.Simulation()
        with self.assertRaisesRegex(Refused, "approval_missing"):
            s.prepare(self.a)
        self.assertEqual(s.status(c.A), "absent")
        self.assertFalse(s.daemon.operations)

    def test_revoked_before_claim(self):
        self.s.owner.revoke(c.A)
        with self.assertRaisesRegex(Refused, "approval_revoked"):
            self.s.execute(self.a)
        self.assertEqual(self.s.ledger.read(c.A)["state"], "approved")
        self.check_hold()

    def test_wrong_peer_launch(self):
        for role, barrier in (("executor", "ipc.PROPOSE.committer"), ("actuator", "ipc.OBS_REPORT.committer"),
                              ("reader", "ipc.READ_PROOF.actuator")):
            with self.subTest(role=role):
                self.reset()
                self.s.clock.at(barrier, lambda _: self.s.switch.instances.update({role: object()}))
                with self.assertRaisesRegex(Refused, "wrong_peer"):
                    self.s.execute(self.a)
                self.assertEqual(self.counts(1), (0, 0, 0, 0))
                if role == "executor":
                    self.assertEqual(self.s.status(c.A), "approved")
                else:
                    self.check_hold()

    def test_forged_proofs(self):
        for barrier in ("ipc.COMMIT_PROOF.actuator", "ipc.OBS_REPORT.committer"):
            with self.subTest(barrier=barrier):
                self.reset()
                self.s.clock.at(barrier, lambda pkt: Packet(object(), pkt.wire))
                with self.assertRaisesRegex(Refused, "wrong_peer"):
                    self.s.execute(self.a)
                self.assertEqual(self.counts(1), (0, 0, 0, 0))
                self.check_hold()

    def test_replay_prior_gate_proofs(self):
        for barrier in ("ipc.COMMIT_PROOF.actuator", "ipc.OBS_REPORT.committer"):
            with self.subTest(barrier=barrier):
                self.reset()
                captured = []
                self.s.clock.at(barrier, captured.append)  # authentic Claim frame
                self.s.clock.at(barrier, lambda _: captured[0])
                with self.assertRaisesRegex(Refused, "stale_frame"):
                    self.s.execute(self.a)
                self.assertNotIn("spend1", self.s.journal.read(c.A))
                self.check_hold()

    def test_publication_substitution_at_finish(self):
        for field, value in (("publication_seq", 2), ("store_identity", "other"), ("decision_digest", "other")):
            with self.subTest(field=field):
                self.reset()
                def corrupt(_):
                    row = self.s.ledger.read(c.A)
                    row["claim"][field] = value
                    self.s.ledger.write(c.A, row, "test.corruption")
                self.s.clock.at("before.finish", corrupt)
                with self.assertRaisesRegex(Refused, "finish_publication"):
                    self.s.execute(self.a)
                self.assertNotIn("agreement", self.s.journal.read(c.A))
                self.check_hold(3)

    def test_same_store_sequence_different_withdrawal(self):
        for rid in (c.A, c.B):
            with self.subTest(rid=rid):
                self.reset()
                self.s.clock.at("before.finish", lambda _: self.s.owner.revoke(rid))
                if rid == c.A:
                    with self.assertRaisesRegex(Refused, "finish_withdrawn"):
                        self.s.execute(self.a)
                    self.assertEqual(self.s.ledger.read(c.A)["state"], "outcome_uncertain")
                    self.check_hold(3)
                else:
                    self.success()
                evidence = self.s.ledger.read(c.A)["finish"]
                self.assertEqual((evidence["publication_seq"], evidence["store_seq"]), (1, 3))
                self.assertEqual(evidence["request_seq"], 3 if rid == c.A else 1)

    def test_revocation_before_operation_gate(self):
        self.s.clock.at("before.create", lambda _: self.s.owner.revoke(c.A))
        with self.assertRaisesRegex(Refused, "approval_revoked"):
            self.s.execute(self.a)
        self.assertNotIn("spend1", self.s.journal.read(c.A))
        self.assertEqual(self.counts(1), (0, 0, 0, 0))
        self.check_hold()

    def test_revocation_mid_handoff(self):
        self.s.clock.at("transport.partial", lambda _: self.s.owner.revoke(c.A))
        with self.assertRaisesRegex(Refused, "approval_revoked"):
            self.s.execute(self.a)
        trace = self.s.clock.trace
        self.assertLess(trace.index("actuator.handoff1.ack"), trace.index("owner.revoked.commit"))
        self.assertLess(trace.index("owner.revoked.commit"), trace.index("daemon.accepted"))
        self.assertEqual(self.counts(1), (1, 1, 1, 1))
        self.assertEqual(self.counts(2), (0, 0, 0, 0))
        self.check_hold(1)

    def test_spend_before_handoff_crash(self):
        self.s.clock.crash_at("spent.create")
        with self.assertRaises(Interrupted):
            self.s.execute(self.a)
        self.assertIn("spend1", self.s.journal.read(c.A))
        self.assertEqual(self.counts(1), (0, 0, 0, 0))
        self.check_hold()
        self.assertEqual(self.s.ledger.read(c.A)["state"], "outcome_uncertain")

    def test_interrupted_partial_frame(self):
        self.s.clock.crash_at("transport.partial")
        with self.assertRaises(Interrupted):
            self.s.execute(self.a)
        self.assertEqual(self.counts(1), (1, 0, 0, 0))
        self.check_hold()

    def test_daemon_finishes_after_crash_and_restart(self):
        self.s.clock.crash_at("daemon.accepted")
        with self.assertRaises(Interrupted):
            self.s.execute(self.a)
        self.assertEqual(self.counts(1), (1, 1, 1, 0))
        self.check_hold()
        self.s.daemon.complete((c.INSTALL, c.A, "submit", 1))
        self.assertEqual(self.counts(1), (1, 1, 1, 1))
        self.check_hold(1)

    def test_durability_faults(self):
        for barrier, effects in (("ledger.pending.commit", 0), ("ledger.confirmed.ack", 0),
                                 ("actuator.reservation.dir_sync", 0), ("actuator.claim.file_sync", 0),
                                 ("actuator.spend1.dir_sync", 0), ("actuator.result1.dir_sync", 1),
                                 ("actuator.journal.file_sync", 3), ("actuator.journal.dir_sync", 3),
                                 ("actuator.agreement.file_sync", 3), ("actuator.agreement.dir_sync", 3),
                                 ("actuator.agreement.ack", 3), ("outside.close.commit", 3)):
            with self.subTest(barrier=barrier):
                self.reset()
                self.s.clock.crash_at(barrier)
                with self.assertRaises(Interrupted):
                    self.s.execute(self.a)
                self.assertIsNone(self.s.lifecycle.status(c.A)["closure"])
                self.check_hold(effects)

    def test_finish_asymmetric_reply_loss(self):
        for role, state in (("committer", "started"), ("actuator", "completed")):
            with self.subTest(role=role):
                self.reset()
                self.s.clock.crash_at("ipc.FINISH_EVIDENCE." + role)
                with self.assertRaises(Interrupted):
                    self.s.execute(self.a)
                self.assertEqual(self.s.ledger.read(c.A)["state"], state)
                self.assertNotIn("agreement", self.s.journal.read(c.A))
                self.check_hold(3)

    def test_lost_final_reply(self):
        for barrier in ("outside.close.ack", "client.ack"):
            with self.subTest(barrier=barrier):
                self.reset()
                self.s.clock.crash_at(barrier)
                with self.assertRaises(Interrupted):
                    self.s.execute(self.a)
                before = self.s.guest_image()
                self.s.restart()
                self.assertEqual(self.s.execute(self.a), "completed")
                self.assertEqual(before, self.s.guest_image())
                self.assertEqual(self.s.daemon.operations, list(c.VERBS))

    def test_later_revocation_preserves_history(self):
        self.success()
        self.s.owner.revoke(c.A)
        self.assertEqual(self.s.status(c.A), "completed")

    def test_inconsistent_durable_histories(self):
        for missing in ("agreement", "claim", "handoff1", "result2", "spend3"):
            with self.subTest(missing=missing):
                self.reset()
                self.success()
                log = self.s.journal.read(c.A)
                del log[missing]
                self.s.journal.write(c.A, log, "test.corruption")
                self.check_hold(3)

    def test_clone_at_last_local_check(self):
        image = self.s.guest_image()
        self.s.clock.at("transport.last_byte", lambda _: self.s.restore_copy(image))
        with self.assertRaisesRegex(Refused, "lineage_denied"):
            self.s.execute(self.a)
        self.assertEqual(self.s.guest_image(), image)
        self.assertEqual(self.counts(1), (1, 0, 0, 0))
        self.assertEqual(self.s.status(c.A), "held")
        with self.assertRaisesRegex(Refused, "lineage_denied"):
            self.s.execute(self.a)
        self.assertFalse(self.s.daemon.operations)

    def test_disk_rollback_preserves_outside_history(self):
        image = self.s.guest_image()
        self.success()
        closure = self.s.lifecycle.status(c.A)
        self.s.restore_copy(image)
        self.assertEqual(self.s.lifecycle.status(c.A), closure)
        self.assertEqual(self.s.status(c.A), "held")
        with self.assertRaisesRegex(Refused, "lineage_denied"):
            self.s.execute(self.a)
        self.assertEqual(self.s.daemon.operations, list(c.VERBS))

    def test_observation_expiry_and_replacement(self):
        self.s.clock.at("ipc.OBS_REPORT.committer", lambda _: setattr(self.s.clock, "now", 11))
        with self.assertRaisesRegex(Refused, "stale_observation"):
            self.s.execute(self.a)
        self.check_hold()
        self.reset()
        self.s.clock.at("before.start", lambda _: setattr(self.s.daemon, "verifier", digest("replacement")))
        with self.assertRaisesRegex(Refused, "fleet_changed"):
            self.s.execute(self.a)
        self.assertNotIn("spend2", self.s.journal.read(c.A))
        self.check_hold(1)

    def test_expiry_at_cutoff_and_after_last_handoff(self):
        self.s.clock.at("spent.create", lambda _: setattr(self.s.clock, "now", 101))
        with self.assertRaisesRegex(Refused, "expired_cutoff"):
            self.s.execute(self.a)
        self.assertEqual(self.counts(1), (0, 0, 0, 0))
        self.check_hold()
        self.reset()
        self.s.clock.at("before.finish", lambda _: setattr(self.s.clock, "now", 101))
        self.success()

    def test_bad_fleet_or_verifier_policy(self):
        for field, bad in (("configured", ("other",)), ("running", ("other",)),
                           ("db_grants", ("owner",)), ("network_peers", ("outside",)),
                           ("mounts", ("host",)), ("schema_matches", False), ("identity", "replacement")):
            with self.subTest(field=field):
                self.reset()
                setattr(self.s.daemon, field, bad)
                with self.assertRaisesRegex(Refused, "fleet_changed"):
                    self.s.execute(self.a)
                self.assertEqual(self.s.status(c.A), "held")
                self.assertEqual(self.counts(1), (0, 0, 0, 0))

    def test_authentic_but_conflicting_claim_projection(self):
        from unittest.mock import patch
        from deploy.automation.c31_simulation import Port
        original = Port.send

        def equivocate(port, kind, recipient, gate, body, reply=None):
            if kind == "OWNER_READY" and recipient == "committer" and "publication_seq" in body:
                body = dict(body, publication_seq=2)
            return original(port, kind, recipient, gate, body, reply)

        with patch.object(Port, "send", equivocate), self.assertRaisesRegex(Refused, "claim_mismatch"):
            self.s.execute(self.a)
        self.assertEqual(self.s.ledger.read(c.A)["claim"]["cutoff_seq"], 2)
        self.assertNotIn("claim", self.s.journal.read(c.A))
        self.assertEqual(self.counts(1), (0, 0, 0, 0))
        self.check_hold()

    def test_mediator_equivocates_about_durable_origin(self):
        from unittest.mock import patch
        original = c.Mediator.sample

        def changed(mediator, ready_hash, origin, final):
            report = original(mediator, ready_hash, origin, final)
            if origin:
                report.update(origin=dict(origin, object_id=digest("Y")), observed_id=digest("Y"))
            return report

        with patch.object(c.Mediator, "sample", changed), self.assertRaisesRegex(Refused, "origin_mismatch"):
            self.s.execute(self.a)
        self.assertEqual(self.counts(2), (0, 0, 0, 0))
        self.check_hold(1)

    def test_daemon_rejects_id_replaced_after_last_local_check(self):
        def schedule(_):
            self.s.clock.at("transport.last_byte", lambda _: setattr(self.s.daemon, "verifier", digest("Y")))
        self.s.clock.at("before.start", schedule)
        with self.assertRaisesRegex(Refused, "object_replaced"):
            self.s.execute(self.a)
        self.assertEqual(self.counts(2), (1, 1, 0, 0))
        self.check_hold(1)

    def test_target_contention_does_not_prepare_a_second_launch(self):
        def contend(_):
            with self.assertRaisesRegex(Refused, "target_busy"):
                self.s.execute(self.b)
        self.s.clock.at("transport.partial", contend)
        self.success()
        self.assertIsNone(self.s.lifecycle.status(c.B))

    def test_external_authority_unavailable(self):
        self.s.clock.at("transport.last_byte", lambda _: setattr(self.s.lifecycle, "available", False))
        with self.assertRaisesRegex(Refused, "lineage_denied"):
            self.s.execute(self.a)
        self.assertEqual(self.s.status(c.A), "held")
        self.assertEqual(self.counts(1), (1, 0, 0, 0))

    def test_unexpected_inherited_ordering_holder(self):
        with self.s.ordering.shared("inherited"), self.assertRaisesRegex(Refused, "lock_ownership"):
            self.s.execute(self.a)
        self.check_hold()

    def test_virtual_clock_rollback(self):
        self.s.clock.now = 5
        self.s.clock.at("spent.create", lambda _: setattr(self.s.clock, "utc_offset", -1))
        with self.assertRaisesRegex(Refused, "clock_regressed"):
            self.s.execute(self.a)
        self.assertEqual(self.counts(1), (0, 0, 0, 0))
        self.check_hold()

    def test_status_requires_consistent_approval_and_original_spends(self):
        for history in ("approval", "operand", "ledger_event"):
            with self.subTest(history=history):
                self.reset()
                self.success()
                if history == "approval":
                    self.s.approvals.restore({})
                elif history == "operand":
                    log = self.s.journal.read(c.A)
                    log["spend2"]["operand"] = digest("Y")
                    self.s.journal.write(c.A, log, "test.corruption")
                else:
                    row = self.s.ledger.read(c.A)
                    event = self.s.journal.read(c.A)["result1"]["confirmed_projection_digest"]
                    row["events"] = [p for p in row["events"] if digest(p) != event]
                    self.s.ledger.write(c.A, row, "test.corruption")
                self.assertEqual(self.s.status(c.A), "held")
                self.assertEqual(self.s.execute(self.a), "held")
                self.assertEqual(self.s.daemon.operations, list(c.VERBS))

    def test_overlapping_withdrawals_survive_restart_in_both_orders(self):
        for first, second in ((c.A, c.B), (c.B, c.A)):
            with self.subTest(first=first):
                self.reset()
                pending = []
                def overlap(_):
                    pending.append(self.s.owner.revoke(second))
                self.s.clock.at("owner.revoked.commit", overlap)
                outcome = self.s.owner.revoke(first)
                self.s.restart()
                for sequence, rid in enumerate((first, second), 3):
                    status = self.s.owner.status(rid)
                    self.assertEqual((status["disposition"], status["request_seq"]), ("revoked", sequence))
                    with self.assertRaisesRegex(Refused, "invalid_approval_change"):
                        self.s.owner.publish(c.signed_fixture(rid))
                self.assertEqual((outcome, pending), ("committed", ["pending"]))
                with self.assertRaisesRegex(Refused, "approval_revoked"):
                    self.s.execute(self.a)
                self.check_hold()

    def test_terminal_head_must_be_the_last_legal_operation_chain(self):
        for field, value in (("ordinal", 0), ("owner_sequence", 0), ("event", 1), ("extra_event", None)):
            with self.subTest(field=field):
                self.reset()
                self.success()
                row = self.s.ledger.read(c.A)
                if field == "extra_event":
                    row["events"].append(row["claim_projection"])
                else:
                    row[field] = value
                self.s.ledger.write(c.A, row, "test.corruption")
                self.check_hold(3)

    def test_wrong_image_same_object_stops_start(self):
        self.s.clock.at("before.start", lambda _: setattr(self.s.daemon, "verifier_image", digest("other")))
        with self.assertRaisesRegex(Refused, "fleet_changed"):
            self.s.execute(self.a)
        self.assertEqual(self.counts(2), (0, 0, 0, 0))
        self.check_hold(1)

    def test_expiry_at_actual_ledger_commit(self):
        for stage in ("pending", "confirmed"):
            for clock in ("now", "utc_offset"):
                with self.subTest(stage=stage, clock=clock):
                    self.reset()
                    self.s.clock.at("ledger." + stage + ".commit", lambda _: setattr(self.s.clock, clock, 101))
                    with self.assertRaises(Refused):
                        self.s.execute(self.a)
                    row = self.s.ledger.read(c.A)
                    self.assertEqual(row["state"], "approved" if stage == "pending" else "started")
                    self.assertEqual(row["confirmed"], stage == "pending")
                    self.assertEqual(self.counts(1), (0, 0, 0, 0))
                    self.check_hold()

    def test_reader_excluded_during_approval_commit(self):
        def enter(_):
            with self.assertRaisesRegex(Refused, "approval_writer_busy"):
                with self.s.ordering.shared("committer"):
                    self.fail("snapshot opened during an exclusive transaction")
        self.s.clock.at("owner.revoked.commit", enter)
        self.assertEqual(self.s.owner.revoke(c.A), "committed")
        self.s.restart()
        self.assertEqual(self.s.owner.status(c.A)["disposition"], "revoked")

    def test_status_rejects_wrong_identity_stale_and_missing_witnesses(self):
        for case in ("ledger_id", "ledger_journal", "old_event", "pending_event", "journal_id", "no_closure",
                     "no_agreement", "no_journal", "no_grant", "owner_rollback", "quiescence"):
            with self.subTest(case=case):
                self.reset()
                self.success()
                row, log = self.s.ledger.read(c.A), self.s.journal.read(c.A)
                if case == "ledger_id":
                    row["events"][0][1] = c.B
                elif case == "ledger_journal":
                    row["claim"]["journal_id"] = "other"
                elif case == "old_event":
                    row["projection"] = row["events"][9]
                elif case == "pending_event":
                    del row["events"][6]
                elif case == "journal_id":
                    log["journal"]["journal_id"] = "other"
                elif case == "no_closure":
                    record = self.s.lifecycle.store.read(c.A)
                    record["admission"] = None
                    self.s.lifecycle.store.write(c.A, record, "test.corruption")
                elif case == "no_grant":
                    record = self.s.lifecycle.store.read(c.A)
                    del record["grant"]
                    self.s.lifecycle.store.write(c.A, record, "test.corruption")
                elif case == "owner_rollback":
                    self.s.approvals.restore({})
                elif case == "quiescence":
                    log["journal"]["quiescence"] = digest("unknown")
                else:
                    del log[case.removeprefix("no_")]
                self.s.ledger.write(c.A, row, "test.corruption")
                self.s.journal.write(c.A, log, "test.corruption")
                self.check_hold(3)

    def test_image_binding_through_start_and_final_evidence(self):
        self.success()
        log = self.s.journal.read(c.A)
        object_id = log["result1"]["object_id"]
        for i, verb in enumerate(c.VERBS, 1):
            self.assertEqual(log[f"spend{i}"]["image"], self.a.pair[1])
            self.assertEqual(log["journal"]["receipts"][i - 1], dict(
                verb=verb, role="verifier", image=self.a.pair[1], object_id=object_id))
        # Present an internally rehashed success, including a matching closure. The
        # underlying start receipt still identifies an image outside the fixed plan.
        log["receipt2"]["image"] = digest("other")
        log["journal"]["receipts"][1] = log["receipt2"]
        jhash = digest(log["journal"])
        row = self.s.ledger.read(c.A)
        row["finish"]["query"]["final_journal_digest"] = jhash
        log["agreement"].update(journal=jhash, finish=digest(row["finish"]))
        self.s.ledger.write(c.A, row, "test.corruption")
        self.s.journal.write(c.A, log, "test.corruption")
        outside = self.s.lifecycle.status(c.A)
        outside["closure"] = digest(log["agreement"])
        self.s.lifecycle.store.write(c.A, dict(grant=self.s.lifecycle.selected(c.A), admission=outside), "test.corruption")
        self.check_hold(3)

    def test_image_replacement_during_start_handoff_or_after_acceptance(self):
        for barrier, counts in (("transport.last_byte", (1, 1, 0, 0)), ("daemon.accepted", (1, 1, 1, 0))):
            with self.subTest(barrier=barrier):
                self.reset()
                def replace_image(_):
                    self.s.daemon.verifier_image = digest("other")
                self.s.clock.at("before.start", lambda _: self.s.clock.at(barrier, replace_image))
                with self.assertRaisesRegex(Refused, "verifier_replaced"):
                    self.s.execute(self.a)
                self.assertEqual(self.counts(2), counts)
                self.check_hold(1)

    def test_same_id_stale_good_observation_cannot_start_wrong_image(self):
        from unittest.mock import patch
        original = c.Mediator.sample
        def replay(mediator, ready, origin, final):
            report = original(mediator, ready, origin, final)
            if origin:
                # Fresh envelope enclosing the previous approved image's fleet projection.
                report["fleet_digest"] = digest(c.expected_view(1, origin["object_id"]))
            return report
        self.s.clock.at("before.start", lambda _: setattr(self.s.daemon, "verifier_image", digest("other")))
        with patch.object(c.Mediator, "sample", replay), self.assertRaisesRegex(Refused, "fleet_changed"):
            self.s.execute(self.a)
        self.assertEqual(self.counts(2), (0, 0, 0, 0))
        self.check_hold(1)

    def test_external_selection_and_ack_precede_any_attachment(self):
        from unittest.mock import patch
        for case in ("absent", "grant_for_B", "wrong_install", "wrong_launch", "unavailable",
                     "outside.launch.commit", "outside.launch.ack", "supervisor.before_attach"):
            with self.subTest(case=case):
                self.reset()
                if case in ("absent", "grant_for_B"):
                    grants = {c.B: self.s.lifecycle.store.read(c.B)} if case == "grant_for_B" else {}
                    self.s.lifecycle.store.restore(grants)
                elif case in ("wrong_install", "wrong_launch"):
                    g = self.s.lifecycle.selected(c.A)
                    if case == "wrong_install":
                        g["identity"]["installation"] = "other"
                    else:
                        g["launch"] = "other"
                    self.s.lifecycle.store.write(c.A, dict(grant=g, admission=None), "test.corruption")
                elif case == "unavailable":
                    self.s.lifecycle.available = False
                else:
                    self.s.clock.crash_at(case)
                with patch.object(c, "Mediator", side_effect=AssertionError("premature attachment")):
                    if case in ("wrong_install", "wrong_launch"):
                        self.assertEqual(self.s.execute(self.a), "held")
                    else:
                        with self.assertRaises((Refused, Interrupted)):
                            self.s.execute(self.a)
                durable = case in ("outside.launch.ack", "supervisor.before_attach")
                self.assertEqual(self.s.lifecycle.status(c.A) is not None, durable)
                self.assertFalse(self.s.journal.read(c.A))
                self.assertEqual(self.counts(1), (0, 0, 0, 0))
                if durable:
                    self.check_hold()
        self.reset()
        self.success()
        trace = self.s.clock.trace
        self.assertLess(trace.index("outside.launch.ack"), trace.index("supervisor.attached"))
        self.assertLess(trace.index("supervisor.attached"), trace.index("actuator.reservation.file_sync"))

    def test_prepare_and_status_replays_cannot_attach_mediator(self):
        from unittest.mock import patch
        for completed in (True, False):
            self.reset()
            if completed:
                self.success()
            else:
                self.s.clock.crash_at("spent.create")
                with self.assertRaises(Interrupted):
                    self.s.execute(self.a)
            self.s.restart()
            with patch.object(c, "Mediator", side_effect=AssertionError("status acquired transport")):
                self.assertEqual(self.s.execute(self.a), "completed" if completed else "held")
                fresh = c.Simulation()
                fresh.owner.publish(self.a)
                fresh.prepare(self.a)
                self.assertIsNone(fresh.lifecycle.status(c.A))

    def test_proof_handlers_are_independently_required(self):
        from unittest.mock import patch
        for peer in (c.Committer, c.LedgerReader):
            self.reset()
            with patch.object(peer, "projection", side_effect=Refused("unavailable")), self.assertRaisesRegex(
                    Refused, "unavailable"):
                self.s.execute(self.a)
            self.assertNotIn("spend1", self.s.journal.read(c.A))
            self.check_hold()

    def test_copy_cannot_deliver_suspended_final_instruction(self):
        image = self.s.guest_image()
        returned = []
        def fork(deliver):
            self.s.restore_copy(image)
            with self.assertRaisesRegex(Refused, "lineage_denied"):
                deliver()
            returned.append(True)
        self.s.clock.at("transport.last_byte", fork)
        with self.assertRaisesRegex(Refused, "lineage_denied"):
            self.s.execute(self.a)
        self.assertEqual(returned, [True])
        self.assertEqual(self.counts(1), (1, 0, 0, 0))
        self.assertEqual(self.s.status(c.B), "held")

    def test_clone_retirement_does_not_cancel_original_accepted_work(self):
        image = self.s.guest_image()
        self.s.clock.crash_at("daemon.accepted")
        with self.assertRaises(Interrupted):
            self.s.execute(self.a)
        self.s.restore_copy(image)
        self.s.daemon.complete((c.INSTALL, c.A, "submit", 1))
        self.assertEqual(self.counts(1), (1, 1, 1, 1))
        for decision in (self.a, self.b):
            with self.assertRaisesRegex(Refused, "lineage_denied"):
                self.s.execute(decision)

    def test_independent_peer_death_during_gate_and_after_cutoff(self):
        for role in ("executor", "owner", "committer", "actuator"):
            for barrier in ("ipc.OWNER_COMMIT_ACK.committer", "ipc.OWNER_USE_ACK.actuator",
                            "transport.partial", "actuator.handoff1.ack"):
                with self.subTest(role=role, barrier=barrier):
                    self.reset()
                    survivors = []
                    def die(_):
                        self.s.kill_peer(role)
                        survivors.extend(self.s.ordering.holders)
                        self.assertEqual(self.s.owner.revoke(c.A), "pending" if survivors else "committed")
                    self.s.clock.at("before.create", lambda _: self.s.clock.at(barrier, die))
                    with self.assertRaises(Refused):
                        self.s.execute(self.a)
                    holders = {"actuator", "committer"} if barrier.endswith(".committer") else {"actuator"}
                    self.assertEqual(set(survivors), holders - {role})
                    self.assertEqual(self.s.owner.status(c.A)["disposition"], "revoked")
                    if barrier == "actuator.handoff1.ack":
                        # A complete handoff can finish once even if the mediator is dead.
                        key = (c.INSTALL, c.A, "submit", 1)
                        if self.counts(1)[2] == 0:
                            self.s.daemon.accept(key)
                        if self.counts(1)[3] == 0:
                            self.s.daemon.complete(key)
                        self.assertEqual(self.counts(1), (1, 1, 1, 1))
                        self.check_hold(1)
                    else:
                        attempts = int(barrier == "transport.partial")
                        self.assertEqual(self.counts(1), (attempts,0, 0, 0))
                        self.check_hold()

    def test_stopped_committer_keeps_its_lock_until_reaped(self):
        def stop(_):
            self.s.stop_peer("committer")
            self.assertEqual(self.s.owner.revoke(c.A), "pending")
        self.s.clock.at("ledger.confirmed.commit", stop)
        with self.assertRaisesRegex(Refused, "wrong_peer"):
            self.s.execute(self.a)
        self.assertEqual(self.s.ordering.holders, {"committer"})
        self.assertEqual(self.s.owner.status(c.A)["disposition"], "published")
        self.assertEqual(self.s.status(c.A), "held")
        with self.assertRaisesRegex(Refused, "job_live"):
            self.s.restart()
        self.s.kill_peer("committer")
        self.assertEqual(self.s.owner.status(c.A)["disposition"], "revoked")
        self.check_hold()

    def test_two_fresh_successful_runs_are_identical(self):
        def capture():
            self.success()
            return (self.s.clock.trace[:], self.s.guest_image(), self.s.lifecycle.store.snapshot(),
                    [self.counts(i) for i in (1, 2, 3)])
        first = capture()
        self.reset()
        self.assertEqual(first, capture())

    def test_proof_client_gets_only_bound_request_endpoints(self):
        from unittest.mock import patch
        original = c.Actuator.witnesses
        observed = []
        def inspect_client(act, gate, *routes):
            self.assertEqual(len(routes), 2)
            for route in routes:
                self.assertTrue(callable(route))
                for operation in ("send", "receive", "transition", "row", "projection", "register"):
                    self.assertFalse(hasattr(route, operation))
            observed.append(gate)
            return original(act, gate, *routes)
        with patch.object(c.Actuator, "witnesses", inspect_client):
            self.success()
        self.assertEqual(len(observed), 5)  # Claim, three operations, Finish

    def test_late_commit_ack_does_not_issue_positive_proof(self):
        self.s.clock.at("ledger.confirmed.ack", lambda _: setattr(self.s.clock, "utc_offset", 101))
        start = len(self.s.clock.trace)
        with self.assertRaisesRegex(Refused, "approval_expired"):
            self.s.execute(self.a)
        self.assertTrue(self.s.reader.status(c.A)["confirmed"])
        self.assertNotIn("ipc.COMMIT_PROOF.actuator", self.s.clock.trace[start:])
        self.check_hold()

    def test_extra_consumed_operation_invalidates_completion(self):
        self.success()
        log = self.s.journal.read(c.A)
        log["spend4"] = dict(log["spend3"], key=[c.INSTALL, c.A, "submit", 4])
        self.s.journal.write(c.A, log, "test.corruption")
        self.check_hold(3)

    def test_outside_authority_compares_the_requested_job_to_its_selection(self):
        grant = self.s.lifecycle.selected(c.A)
        wrong = (c.Job(self.b, grant["launch"]), c.Job(self.a, "another-launch"),
                 c.Job(replace(self.a, mode="apply"), grant["launch"]))
        for job in wrong:
            with self.subTest(job=job), self.assertRaisesRegex(Refused, "outside_denied"):
                self.s.lifecycle.admit(self.s.handle, job)
        self.assertIsNone(self.s.lifecycle.status(c.A))
        self.assertIsNone(self.s.lifecycle.status(c.B))
        self.success()

    def test_local_publication_alone_cannot_launch(self):
        fresh = c.Simulation()
        fresh.owner.publish(self.a)
        fresh.prepare(self.a)
        with self.assertRaisesRegex(Refused, "outside_denied"):
            fresh.execute(self.a)
        self.assertIsNone(fresh.lifecycle.status(c.A))
        self.assertFalse(fresh.journal.read(c.A))
        self.assertFalse(fresh.daemon.operations)

    def test_conflicting_publication_cannot_reinstate_withdrawn_approval(self):
        def conflict(_):
            with self.assertRaisesRegex(Refused, "approval_change_pending"):
                self.s.owner.publish(self.a)
        self.s.clock.at("owner.revoked.commit", conflict)
        self.assertEqual(self.s.owner.revoke(c.A), "committed")
        self.s.restart()
        with self.assertRaisesRegex(Refused, "invalid_approval_change"):
            self.s.owner.publish(self.a)
        self.assertEqual(self.s.owner.status(c.A)["request_seq"], 3)
        with self.assertRaisesRegex(Refused, "approval_revoked"):
            self.s.execute(self.a)
        self.check_hold()
