"""Offline admission tests with synthetic approvals and a private disposable ledger."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location(
    "rehearsal_request", Path(__file__).resolve().parents[1] / "automation/rehearsal_request.py")
admission = importlib.util.module_from_spec(spec)
spec.loader.exec_module(admission)


class AdmissionTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name) / "approvals"
        self.directory.mkdir(mode=0o700)
        self.ledger = Path(tmp.name) / "ledger.sqlite"
        self.request = {
            "version": 1, "request_id": "a" * 32, "target": "rehearsal-" + "b" * 32,
            "scope": "full", "mode": "preflight", "issued_at": 1000, "expires_at": 1200,
            "publisher_run_id": 101, "publisher_attempt": 2, "commit": "1" * 40,
            "artifact_id": 1001, "archive_digest": "sha256:" + "2" * 64,
            "manifest_digest": "sha256:" + "3" * 64,
            "frontend_image": "ghcr.io/azuneko1110/mortis-ai-frontend@sha256:" + "4" * 64,
            "backend_image": "ghcr.io/azuneko1110/mortis-ai-backend@sha256:" + "5" * 64,
            "verifier_run_id": 102, "verifier_attempt": 1, "verifier_sha": "6" * 40,
        }
        admission.initialize_ledger(self.ledger, self.request["target"])
        clock = patch.object(admission.time, "time", return_value=1100)
        self.clock = clock.start()
        self.addCleanup(clock.stop)

    def approve(self, request):
        path = self.directory / (request["request_id"] + ".json")
        path.write_text(json.dumps(request))
        path.chmod(0o600)
        return path

    def send(self, raw=None):
        return admission.submit(json.dumps(self.request).encode() if raw is None else raw,
                                approvals=self.directory, ledger=self.ledger)

    def count(self):
        with closing(sqlite3.connect(self.ledger)) as db:
            return db.execute("SELECT count(*) FROM receipts").fetchone()[0]

    def published_manifest(self):
        return {"run": "https://github.com/azuneko1110/mortis-ai/actions/runs/101/attempts/2",
                "commit": self.request["commit"], "images": {"FRONTEND": self.request["frontend_image"],
                                                            "BACKEND": self.request["backend_image"]}}

    def approval_for_bytes(self, raw):
        digest = "sha256:" + hashlib.sha256(raw).hexdigest()
        return json.dumps(dict(self.request, manifest_digest=digest)).encode()

    def test_manifest_handoff_preserves_exact_publisher_bytes(self):
        raw = (json.dumps(self.published_manifest(), indent=2) + "\n").encode()
        approval = self.approval_for_bytes(raw)
        self.assertIs(admission.match_manifest_bytes(approval, raw), raw)
        with self.assertRaisesRegex(admission.Refusal, "^manifest_digest_mismatch$"):
            admission.match_manifest_bytes(approval, raw.rstrip())
        self.assertEqual(self.count(), 0)

    def test_matching_byte_digest_still_requires_all_publisher_identities(self):
        manifest = self.published_manifest()
        for changes in ({"run": manifest["run"].replace("/101/", "/102/")},
                        {"run": manifest["run"][:-1] + "3"}, {"commit": "7" * 40},
                        {"images": dict(manifest["images"], BACKEND=self.request["frontend_image"])},
                        {"images": dict(manifest["images"], FRONTEND=self.request["backend_image"])},
                        {"private-extra-field": True}):
            raw = json.dumps(dict(manifest, **changes)).encode()
            with self.subTest(fields=list(changes)), self.assertRaisesRegex(admission.Refusal, "^manifest_identity_mismatch$"):
                admission.match_manifest_bytes(self.approval_for_bytes(raw), raw)

    def test_malformed_manifest_rejected_without_echoing_input(self):
        for raw in (b"", b" " * 32769, b"\xff", b"{", b'{"images":{"private":0,"private":0}}'):
            with self.subTest(size=len(raw)), self.assertRaisesRegex(admission.Refusal, "^invalid_manifest$"):
                admission.match_manifest_bytes(self.approval_for_bytes(raw), raw)

    def test_every_allowed_operation_only_creates_an_offline_receipt(self):
        for i, scope in enumerate(("backend", "frontend", "full")):
            for j, mode in enumerate(("apply", "preflight")):
                self.request.update(request_id=f"{2*i+j:032x}", scope=scope, mode=mode)
                self.approve(self.request)
                self.assertEqual(self.send(), {"status": "recorded_offline",
                                               "request_id": self.request["request_id"], "recorded_at": 1100})
        self.assertEqual(self.count(), 6)

    def test_missing_and_revoked_approval(self):
        refused = {"status": "refused", "reason": "not_authorized"}
        self.assertEqual(self.send(), refused)
        path = self.approve(self.request)
        self.assertEqual(self.send()["status"], "recorded_offline")
        path.unlink()
        self.assertEqual(self.send(), refused)
        self.assertEqual(self.count(), 1)

    def test_approval_binds_each_identity_scope_mode_and_deadline(self):
        self.approve(self.request)
        replacements = {
            "target": "rehearsal-" + "c" * 32, "request_id": "d" * 32, "scope": "frontend", "mode": "apply",
            "commit": "7" * 40, "frontend_image": self.request["frontend_image"][:-1] + "7",
            "backend_image": self.request["backend_image"][:-1] + "7", "verifier_sha": "8" * 40,
            "archive_digest": "sha256:" + "9" * 64, "manifest_digest": "sha256:" + "0" * 64,
        }
        for key in ("issued_at", "expires_at", "artifact_id", "publisher_attempt", "publisher_run_id",
                    "verifier_attempt", "verifier_run_id"):
            replacements[key] = self.request[key] + 1
        for key, value in replacements.items():
            with self.subTest(key=key), patch.dict(self.request, {key: value}):
                self.assertEqual(self.send(), {"status": "refused", "reason": "not_authorized"})
        self.assertEqual(self.count(), 0)

    def test_invalid_input_is_bounded_and_never_echoed(self):
        self.approve(self.request)
        raw = json.dumps(self.request).encode()
        bad = [None, b"", b"x" * 4097, b"{", b"[]", b"\xff", raw + b"{}", raw.replace(b'"version":', b'"version": 1, "version":'),
               b"[" * 1500 + b"]" * 1500]
        for field, value in (("version", True), ("request_id", "../private"), ("target", "production"),
                             ("verifier_attempt", True), ("scope", []), ("mode", "private-input"),
                             ("publisher_run_id", 1.0), ("expires_at", 9999), ("issued_at", -1),
                             ("frontend_image", "ghcr.io/azuneko1110/mortis-ai-frontend:latest"),
                             ("extra", "private-input")):
            bad.append(json.dumps(dict(self.request, **{field: value})).encode())
        bad.append(json.dumps({"request_id": self.request["request_id"]}).encode())
        for payload in bad:
            with self.subTest(size=len(payload) if payload is not None else None):
                self.assertEqual(admission.submit(payload, approvals=self.directory, ledger=self.ledger),
                                 {"status": "refused", "reason": "invalid_request"})
        self.assertEqual(self.count(), 0)

    def test_approval_must_be_active_at_first_admission(self):
        self.approve(self.request)
        for now in (999, 1200, 1201):
            self.clock.return_value = now
            self.assertEqual(self.send()["reason"], "approval_inactive")
        self.assertEqual(self.count(), 0)
        self.clock.return_value = 1000
        self.assertEqual(self.send()["status"], "recorded_offline")

    def test_duplicate_after_lost_reply_returns_original_even_after_expiry(self):
        self.approve(self.request)
        first = self.send()
        self.clock.return_value = 1300
        reordered = dict(reversed(list(self.request.items())))
        self.assertEqual(self.send(json.dumps(reordered, indent=2).encode()), first)
        self.assertEqual(self.count(), 1)

    def test_concurrent_duplicate_submissions(self):
        self.approve(self.request)
        with ThreadPoolExecutor(max_workers=8) as pool:
            receipts = list(pool.map(lambda _: self.send(), range(16)))
        self.assertEqual(receipts, [receipts[0]] * 16)
        self.assertEqual(receipts[0]["status"], "recorded_offline")
        self.assertEqual(self.count(), 1)

    def test_trusted_reuse_of_id_with_new_content_sets_persistent_hold(self):
        self.approve(self.request)
        self.send()
        self.request["mode"] = "apply"
        self.approve(self.request)
        self.assertEqual(self.send()["reason"], "operator_review_required")
        self.request["request_id"] = "c" * 32
        self.approve(self.request)
        self.assertEqual(self.send()["reason"], "operator_review_required")
        self.assertEqual(self.count(), 1)

    def test_foreign_rehearsal_approval_cannot_be_used_here(self):
        self.request["target"] = "rehearsal-" + "d" * 32
        self.approve(self.request)
        self.assertEqual(self.send()["reason"], "not_authorized")
        self.assertEqual(self.count(), 0)

    def test_untrusted_or_malformed_approval_file(self):
        path = self.approve(self.request)
        path.chmod(0o666)
        self.assertEqual(self.send()["reason"], "not_authorized")
        path.chmod(0o600)
        self.directory.chmod(0o777)
        self.assertEqual(self.send()["reason"], "not_authorized")
        self.directory.chmod(0o700)
        path.write_bytes(b"private-malformed-data")
        self.assertEqual(self.send()["reason"], "not_authorized")
        real = path.rename(path.with_suffix(".private"))
        path.symlink_to(real)
        self.assertEqual(self.send()["reason"], "not_authorized")
        path.unlink()
        os.link(real, path)
        self.assertEqual(self.send()["reason"], "not_authorized")
        self.assertEqual(self.count(), 0)

    def test_ledger_loss_corruption_or_failed_write_refuses(self):
        self.approve(self.request)
        with self.assertRaises(FileExistsError):
            admission.initialize_ledger(self.ledger, self.request["target"])
        with closing(sqlite3.connect(self.ledger)) as db, db:
            db.execute("CREATE TRIGGER stop BEFORE INSERT ON receipts BEGIN SELECT RAISE(ABORT,'private'); END")
        self.assertEqual(self.send(), {"status": "refused", "reason": "ledger_unavailable"})
        self.assertEqual(self.count(), 0)
        self.ledger.write_bytes(b"private-corrupt-data")
        self.assertEqual(self.send()["reason"], "ledger_unavailable")
        self.ledger.unlink()
        self.assertEqual(self.send()["reason"], "ledger_unavailable")
        self.assertFalse(self.ledger.exists())
