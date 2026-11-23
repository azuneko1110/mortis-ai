"""Rehearsal-only approval, with synthetic GitHub/GHCR and real offline OpenSSH signatures."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stdout
from copy import deepcopy
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from deploy.automation import collect_approval as collector
from deploy.automation import operator_approval as approval
from deploy.tests import test_published_release as fixtures


NOW = 1893456000  # 2030-01-01 UTC, independent of OS timezone
TARGET = "rehearsal-" + "e" * 32
VERIFIER_SHA = "c" * 40


def policy_for(images):
    return {"target": TARGET, "repository_id": 7, "verifier_sha": VERIFIER_SHA,
            "contract_digest": "sha256:" + "d" * 64, "baseline": {k.lower(): v for k, v in images.items()}}


def fixture_signer(directory):
    key = directory / "test-key"
    subprocess.run(["/usr/bin/ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", str(key)], check=True)
    signers = directory / "allowed_signers"
    kind, public, *_ = key.with_suffix(".pub").read_text().split()
    signers.write_text(f"{approval.PRINCIPAL} {kind} {public}\n")
    return key, signers


def sign(key, raw, namespace=approval.NAMESPACE):
    return subprocess.run(["/usr/bin/ssh-keygen", "-Y", "sign", "-f", str(key), "-n", namespace],
                          input=raw, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True).stdout


class CollectionFixture(fixtures.PublishedReleaseFixture):
    def setUp(self):
        super().setUp()
        self.policy = policy_for(self.manifest["images"])
        self.verifier_run = dict(fixtures.workflow_run("deploy-production.yml", "workflow_dispatch", 81),
                                 head_sha=VERIFIER_SHA)
        self.selected = deepcopy(self.verifier_run)
        self.gh = fixtures.release.GitHub("test-token")
        self.registry_client = fixtures.release.Registry("user", "test-token")
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.record_path = Path(self.temp.name) / "verification.json"
        fixtures.release.verify(self.gh, self.registry_client, "73", "2", fixtures.SHA,
                                "frontend", "apply", self.record_path)
        self.record = json.loads(self.record_path.read_bytes())
        self.verifier_artifact = dict(self.artifacts[0], id=92, name="verified-81-2",
                                     workflow_run=dict(self.artifacts[0]["workflow_run"], id=81, head_sha=VERIFIER_SHA))
        self.proof_archive()
        self.calls.clear()
        for hook in (patch.object(collector, "release", fixtures.release),
                     patch.object(collector.time, "time", return_value=NOW),
                     patch.object(collector.secrets, "token_hex", return_value="f" * 32)):
            hook.start()
            self.addCleanup(hook.stop)

    def proof_archive(self):
        self.proof = fixtures.archive([("verification.json", fixtures.encode(self.record))])
        self.verifier_artifact["digest"] = fixtures.release.digest_of(self.proof)

    def fetch(self, url, headers, **kwargs):
        if "/runs/81" in url or url.endswith("/92/zip"):
            self.calls.append(url)
            if url.endswith("/81"):
                return fixtures.encode(self.verifier_run)
            if url.endswith("/81/attempts/2"):
                return fixtures.encode(self.selected)
            if "/runs/81/artifacts?name=verified-81-2&per_page=100" in url:
                return fixtures.encode({"artifacts": [self.verifier_artifact], "total_count": 1})
            if url.endswith("/92/zip"):
                return self.proof
            self.fail("Unexpected verifier endpoint")
        return super().fetch(url, headers, **kwargs)

    def collect(self):
        return collector.collect(self.gh, self.registry_client, self.policy, "73", "2", fixtures.SHA,
                                 "81", "2", "frontend", "apply", "600")


class CollectionTests(CollectionFixture):
    def test_verified_release_to_signed_approval_and_revocation(self):
        root = Path(self.temp.name)
        key, signers = fixture_signer(root)
        path = root / "approvals.sqlite"
        approval.initialize(path, TARGET)
        raw = self.collect()
        req = approval.encode(json.loads(raw)["request"])
        issued = approval.operate(path, self.policy, signers, "publish", raw=raw, signature=sign(key, raw))
        checked = approval.operate(path, self.policy, signers, "check", raw=req)
        self.assertEqual(issued["decision_sha256"], checked["decision_sha256"])
        approval.operate(path, self.policy, signers, "revoke", rid=issued["request_id"])
        with self.assertRaisesRegex(approval.Refusal, "approval_revoked"):
            approval.operate(path, self.policy, signers, "check", raw=req)

    def test_replays_verifier_reads_real_fixture_bytes_and_caps_expiry(self):
        self.verifier_artifact["expires_at"] = "2030-01-01T00:05:00Z"
        # The wall clock in get_artifact must also regard this fixture as current.
        from datetime import datetime, timezone
        with patch.object(fixtures.release, "datetime", wraps=datetime) as clock:
            clock.now.return_value = datetime.fromtimestamp(NOW, timezone.utc)
            decision = json.loads(self.collect())
        self.assertEqual(decision["manifest"].encode(), fixtures.encode(self.manifest))
        self.assertEqual(decision["request"]["expires_at"], NOW + 300)
        self.assertEqual(decision["verification_artifact"]["id"], 92)
        self.assertEqual(decision["request"]["verifier_sha"], VERIFIER_SHA)
        for service in ("frontend", "backend"):
            self.assertTrue(any(service + "/blobs/" in url for url in self.calls))
        self.assertTrue(any("/91/zip" in url for url in self.calls))

    def test_verifier_workflow_exact_attempt_and_pinned_identity(self):
        for field, value in (("id", 73), ("run_attempt", 1), ("conclusion", "failure"),
                             ("head_sha", fixtures.SHA), ("head_branch", "other"),
                             ("path", ".github/workflows/publish-images.yml"), ("event", "push")):
            with self.subTest(field=field), patch.dict(self.selected, {field: value}), self.assertRaises(fixtures.release.Refused):
                self.collect()
        with patch.dict(self.policy, repository_id=8), self.assertRaisesRegex(approval.Refusal, "repository_mismatch"):
            self.collect()

    def test_verifier_record_must_match_new_independent_download(self):
        for field, value in (("artifact_id", 90), ("archive_digest", "sha256:" + "a"*64),
                             ("manifest_digest", "sha256:" + "a"*64), ("publisher_attempt", 1),
                             ("publisher_run_id", 72), ("scope", "full"), ("mode", "preflight"),
                             ("frontend_image", "other"), ("ci", {}), ("version", True)):
            with self.subTest(field=field), patch.dict(self.record, {field: value}):
                self.proof_archive()
                with self.assertRaisesRegex(approval.Refusal, "verification_record_mismatch"):
                    self.collect()

    def test_damaged_expired_or_missing_verifier_record(self):
        for changes in ({"digest": "sha256:" + "9"*64}, {"expired": True}, {"name": "other"}):
            with patch.dict(self.verifier_artifact, changes), self.assertRaises(fixtures.release.Refused):
                self.collect()
        self.proof = fixtures.archive([("summary.md", "Pass")])
        self.verifier_artifact["digest"] = fixtures.release.digest_of(self.proof)
        with self.assertRaises(fixtures.release.Refused):
            self.collect()

    def test_unavailable_evidence_has_no_output_file_or_diagnostic_leak(self):
        self.unavailable = "/blobs/"
        policy = Path(self.temp.name) / "policy"
        policy.write_bytes(approval.encode(self.policy))
        out = policy.with_name("unsigned")
        args = [str(policy), str(out), "73", "2", fixtures.SHA, "81", "2", "frontend", "apply", "300"]
        buf = io.StringIO()
        with patch.dict(os.environ, GH_TOKEN="test-token", GITHUB_ACTOR="user"), redirect_stdout(buf):
            self.assertEqual(collector.main(args), 1)
        self.assertFalse(out.exists())
        self.assertNotIn("private-error-secret", buf.getvalue())
        self.assertNotIn("test-token", buf.getvalue())


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.key, self.signers = fixture_signer(self.directory)
        self.db = self.directory / "approvals.sqlite"
        approval.initialize(self.db, TARGET)
        images = {svc.upper(): f"ghcr.io/azuneko1110/mortis-ai-{svc}@sha256:" + "d"*64 for svc in ("frontend", "backend")}
        self.policy = policy_for(images)
        manifest = fixtures.encode({"commit": fixtures.SHA, "run": fixtures.RUN_URL, "images": images})
        self.req = {"request_id": "1"*32, "version": 1, "target": TARGET, "scope": "frontend", "mode": "apply",
                    "issued_at": NOW, "expires_at": NOW + 600, "publisher_run_id": 73, "publisher_attempt": 2,
                    "commit": fixtures.SHA, "artifact_id": 91, "archive_digest": "sha256:" + "3"*64,
                    "manifest_digest": fixtures.release.digest_of(manifest), "verifier_run_id": 81,
                    "verifier_attempt": 2, "verifier_sha": VERIFIER_SHA,
                    "frontend_image": images["FRONTEND"], "backend_image": images["BACKEND"]}
        self.decision = {"format": approval.NAMESPACE, "policy": self.policy, "request": self.req,
                         "manifest": manifest.decode(), "ci": {"ci.yaml": [1,2], "backend-ci.yaml": [3,1]},
                         "artifact_expires_at": NOW+650, "verification_artifact": {"id": 92, "digest": "sha256:"+"4"*64}}
        self.raw = approval.encode(self.decision)
        self.sig = sign(self.key, self.raw)
        timer = patch.object(approval.time, "time", return_value=NOW)
        self.clock = timer.start()
        self.addCleanup(timer.stop)

    def op(self, action, **kwargs):
        return approval.operate(self.db, self.policy, self.signers, action, **kwargs)

    def publish(self):
        return self.op("publish", raw=self.raw, signature=self.sig)

    def check(self):
        return self.op("check", raw=approval.encode(self.req))

    def test_signed_create_once_read_only_exact_request(self):
        result = self.publish()
        self.assertEqual(result["status"], "published")
        before = self.db.read_bytes()
        self.assertEqual(self.check()["decision_sha256"], result["decision_sha256"])
        self.assertEqual(before, self.db.read_bytes())
        with self.assertRaisesRegex(approval.Refusal, "id_already_used"):
            self.publish()
        for change in ({"scope": "full"}, {"mode": "preflight"}, {"verifier_attempt": 1},
                       {"publisher_run_id": 200}, {"request_id": "5"*32}, {"expires_at": NOW+599}):
            with self.subTest(change=change), patch.dict(self.req, change), self.assertRaises(approval.Refusal):
                self.check()

    def test_signature_principal_namespace_and_signed_bytes(self):
        with tempfile.TemporaryDirectory() as other:
            wire_key, _ = fixture_signer(Path(other))
            wire_signature = sign(wire_key, self.raw)
        for data, sig in ((self.raw + b" ", self.sig), (self.raw, sign(self.key, self.raw, "different-purpose")),
                          (self.raw, wire_signature),
                          (self.raw, b"no signature")):
            with self.assertRaisesRegex(approval.Refusal, "invalid_signature"):
                self.op("publish", raw=data, signature=sig)
        self.signers.write_text(self.signers.read_text().replace(approval.PRINCIPAL, "m24wire"))
        with self.assertRaisesRegex(approval.Refusal, "invalid_signature"):
            self.publish()

    def test_manifest_policy_and_expiry_rechecked_even_if_signed(self):
        wrong = deepcopy(self.policy)
        wrong["baseline"]["backend"] = wrong["baseline"]["backend"][:-1] + "a"
        for change in ({"manifest": self.decision["manifest"] + "\n"}, {"policy": wrong},
                       {"artifact_expires_at": NOW+100}, {"extra": True}):
            with self.subTest(change=list(change)), patch.dict(self.decision, change):
                raw = approval.encode(self.decision)
                with self.assertRaises(approval.Refusal):
                    self.op("publish", raw=raw, signature=sign(self.key, raw))
        self.publish()
        for change in ({"contract_digest": "sha256:"+"7"*64}, {"verifier_sha": "5"*40}, {"baseline": wrong["baseline"]}):
            with patch.dict(self.policy, change), self.assertRaisesRegex(approval.Refusal, "policy_mismatch"):
                self.check()
        for moment in (NOW-1, NOW+600):
            self.clock.return_value = moment
            with self.assertRaisesRegex(approval.Refusal, "approval_inactive"):
                self.check()

    def test_revoke_is_durable_and_idempotent_even_before_publication(self):
        rid = self.req["request_id"]
        self.publish()
        first = self.op("revoke", rid=rid)
        self.clock.return_value = NOW+30
        self.assertEqual(first, self.op("revoke", rid=rid))
        with self.assertRaisesRegex(approval.Refusal, "approval_revoked"):
            self.check()
        with self.assertRaisesRegex(approval.Refusal, "approval_revoked"):
            self.publish()
        self.req["request_id"] = "2"*32
        self.op("revoke", rid=self.req["request_id"])
        raw = approval.encode(self.decision)
        with self.assertRaisesRegex(approval.Refusal, "approval_revoked"):
            self.op("publish", raw=raw, signature=sign(self.key, raw))

    def test_concurrent_publish_is_create_once(self):
        def attempt(i):
            try:
                return self.publish()["status"]
            except approval.Refusal as error:
                return str(error)
        with ThreadPoolExecutor(2) as pool:
            self.assertCountEqual(pool.map(attempt, range(2)), ["published", "id_already_used"])

    def test_unsafe_storage_and_wrong_identity_fail_closed(self):
        with self.assertRaises(FileExistsError):
            approval.initialize(self.db, TARGET)
        self.db.chmod(0o644)
        with self.assertRaisesRegex(approval.Refusal, "ledger_unavailable"):
            self.publish()
        self.db.chmod(0o600)
        alias = self.directory / "alias"
        os.link(self.db, alias)
        with self.assertRaisesRegex(approval.Refusal, "ledger_unavailable"):
            self.publish()
        alias.unlink()
        self.db.unlink()
        with self.assertRaises(FileNotFoundError):
            self.publish()
        self.assertFalse(self.db.exists())
        with patch.object(approval.pwd, "getpwnam") as user, redirect_stdout(io.StringIO()) as out:
            user.return_value.pw_uid = os.geteuid()+1
            self.assertEqual(approval.main(["revoke", self.req["request_id"]]), 1)
        self.assertEqual(json.loads(out.getvalue())["reason"], "wrong_identity")

    def test_installation_rejects_wrong_host_marker_and_unsafe_permissions(self):
        with patch.object(approval.os, "uname") as uname:
            uname.return_value.nodename = "unrelated-host"
            with self.assertRaisesRegex(approval.Refusal, "wrong_host"):
                approval.check_instance(TARGET)
            uname.return_value.nodename = "m24a-" + "e"*12
            with patch.object(approval, "check_directory"), patch.object(approval, "read_file", return_value=b"other"):
                with self.assertRaisesRegex(approval.Refusal, "wrong_target"):
                    approval.check_instance(TARGET)
        self.directory.chmod(0o755)
        with self.assertRaisesRegex(approval.Refusal, "unsafe_directory"):
            approval.check_directory(self.directory, os.getuid(), 0o700)
        self.signers.chmod(0o644)
        with self.assertRaisesRegex(approval.Refusal, "unsafe_file"):
            approval.read_file(self.signers, 4096, owner=os.getuid(), mode=0o444)
        alias = self.directory / "link"
        alias.symlink_to(self.signers)
        with self.assertRaises(OSError):
            approval.read_file(alias, 4096)


if __name__ == "__main__":
    unittest.main()
