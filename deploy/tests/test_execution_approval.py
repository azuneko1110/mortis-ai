"""A2 target and signed evidence fixtures. No Docker, network, real policy or execution ledger."""
from contextlib import closing
from copy import deepcopy
import json
import os
from pathlib import Path
import re
import sqlite3
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from deploy.automation import execution_approval as execution
from deploy.automation import operator_approval as approval
from deploy.tests import test_operator_approval as operator


class ExecutionApprovalFixture(operator.CollectionFixture):
    def setUp(self):
        super().setUp()
        self.root = Path(self.temp.name)
        self.marker = "rehearsal-" + "1" * 32
        repo = 1453294300
        for row in (self.publisher, self.attempt, self.verifier_run, self.selected, *(v[0] for v in self.ci.values())):
            for name in ("repository", "head_repository"):
                row[name]["id"] = repo
        for artifact in (self.artifacts[0], self.verifier_artifact):
            artifact["workflow_run"].update(repository_id=repo, head_repository_id=repo)
        self.record["repository_id"] = repo
        self.proof_archive()
        self.policy.update(format=execution.NAMESPACE, hostname=execution.HOST, target=self.marker,
                           physical_target=execution.PHYSICAL, repository_id=repo,
                           ca_digest="sha256:" + "1"*64, caddy_image="docker.io/library/caddy@sha256:" + "2"*64,
                           postgres_image="docker.io/pgvector/pgvector@sha256:" + "3"*64)
        self.policy.update({field: execution.digest(path.read_bytes())
                            for field, (path, _) in execution.REVIEWED_FILES.items()})
        self.obs = {field: self.policy[field] for field in (
            "target", "hostname", "physical_target", "ca_digest", "caddy_image", "postgres_image",
            *execution.REVIEWED_FILES)}
        self.obs.update(kind="live-admin-observation-v1", observed_at=operator.NOW-30, apps={},
                        database={"identity": "postgres:5432/mortis_ai_rehearsal", "schema": "public",
                                  "major": 17, "installation": "COMPLETE", "flyway_version": 19},
                        health={name: True for name in execution.HEALTH_CHECKS})
        for i, (svc, ref) in enumerate(self.policy["baseline"].items(), 1):
            self.obs["apps"][svc] = {"configured": ref, "running": ref, "revision": "4"*40,
                                     "container_id": str(i)*64, "image_id": "sha256:" + str(i)*64}
        self.observed = approval.encode(self.obs)
        self.policy["observation_digest"] = execution.digest(self.observed)

    def collect(self):
        return execution.collect(self.gh, self.registry_client, self.policy, self.marker, self.observed, "73",
                                 "2", operator.fixtures.SHA, "81", "2", "frontend", "apply", "600")

    def fixture_host(self):
        # Emulate the trusted installation paths/UID in our private temp tree; run the real record transactions.
        for name in ("config", "store"):
            (self.root / name).mkdir()
        config, store = self.root / "config", self.root / "store"
        key, pin = operator.fixture_signer(self.root)
        (config / "allowed_signers").write_text(pin.read_text().replace(approval.PRINCIPAL, execution.PRINCIPAL))
        (config / "policy.json").write_bytes(approval.encode(self.policy))
        (config / "observation.json").write_bytes(self.observed)
        installed = {}
        for field, (src, fingerprint) in execution.REVIEWED_FILES.items():
            path = self.root / src.name
            path.write_bytes(src.read_bytes())
            path.chmod(0o444)
            installed[field] = (path, fingerprint)
        for path in config.iterdir():
            path.chmod(0o444)
        read = approval.read_file

        def fixture_read(path, limit, *, owner=None, mode=None):
            return read(path, limit, owner=os.getuid() if owner == 0 else owner, mode=mode)

        for hook in (patch.object(execution, "CONFIG", config), patch.object(execution, "STORE", store),
                     patch.object(execution, "host_marker", return_value=self.marker),
                     patch.dict(execution.REVIEWED_FILES, installed), patch.object(approval, "check_directory"),
                     patch.object(approval, "read_file", side_effect=fixture_read)):
            hook.start()
            self.addCleanup(hook.stop)
        return key, store / "approvals.sqlite"


class ExecutionApprovalTests(ExecutionApprovalFixture):
    def test_execution_collection_requires_phase_one_record_for_exact_operation(self):
        self.record["scope"] = "full"
        self.proof_archive()
        with self.assertRaisesRegex(approval.Refusal, "verification_record_mismatch"):
            self.collect()

    def test_missing_or_wrong_reviewed_bytes_or_target(self):
        changes = ({"contract_digest": None}, {"contract_digest": "sha256:" + "7"*64},
                   {"target": execution.PHYSICAL}, {"physical_target": self.marker},
                   {"hostname": "mortis-ai-prod-01"}, {"repository_id": 1},
                   {"postgres_image": "pgvector/pgvector:latest"})
        for change in changes:
            with self.subTest(change=change), patch.dict(self.policy, change), self.assertRaises(approval.Refusal):
                self.collect()
        old_path = execution.REVIEWED_FILES["contract_digest"][0].with_name("APPROVAL_ONLY_V1.md")
        old_hash = execution.digest(old_path.read_bytes())
        _, new_hash = execution.REVIEWED_FILES["contract_digest"]
        with patch.dict(execution.REVIEWED_FILES, contract_digest=(old_path, new_hash)), \
             patch.dict(self.policy, contract_digest=old_hash), self.assertRaisesRegex(approval.Refusal, "bytes_mismatch"):
            self.collect()
        self.assertFalse(self.calls)

    def test_independent_observation_and_baseline_required(self):
        for change in ({"kind": "synthetic"}, {"apps": self.policy["baseline"]}, {"target": execution.PHYSICAL},
                       {"observed_at": operator.NOW-3600}, {"observed_at": operator.NOW+1},
                       {"health": dict(self.obs["health"], https_login_200=False)},
                       {"database": dict(self.obs["database"], identity="postgres:5432/mortis_ai_production")},
                       {"database": dict(self.obs["database"], flyway_version=18)}):
            with patch.dict(self.obs, change):
                self.observed = approval.encode(self.obs)
                with patch.dict(self.policy, observation_digest=execution.digest(self.observed)), self.assertRaises(approval.Refusal):
                    self.collect()
        changed = deepcopy(self.obs)
        changed["apps"]["backend"]["running"] = self.policy["baseline"]["frontend"]
        self.observed = approval.encode(changed)
        with patch.dict(self.policy, observation_digest=execution.digest(self.observed)), self.assertRaisesRegex(approval.Refusal, "baseline_mismatch"):
            self.collect()
        with self.assertRaisesRegex(approval.Refusal, "observation_mismatch"):
            self.collect()
        self.assertFalse(self.calls)

    def test_separate_signature_publication_expiry_revocation_and_no_claim(self):
        raw = self.collect()
        req = json.loads(raw)["request"]
        self.assertTrue(any("/blobs/" in url for url in self.calls))
        self.assertTrue(any("/92/zip" in url for url in self.calls))
        key, db = self.fixture_host()
        sig = operator.sign(key, raw, execution.NAMESPACE)
        execution.record("init")
        self.assertEqual(execution.record("publish", raw=raw, signature=sig)["status"], "published")
        with self.assertRaisesRegex(approval.Refusal, "id_already_used"):
            execution.record("publish", raw=raw, signature=sig)
        request = approval.encode(req)
        self.assertEqual(execution.record("check", raw=request)["status"], "matched")
        with self.assertRaisesRegex(approval.Refusal, "unknown_action"):
            execution.record("activate", raw=request)
        with closing(sqlite3.connect(db)) as con:
            self.assertEqual({r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")},
                             {"approvals", "revocations", "instance"})
        with patch.object(execution.time, "time", return_value=req["expires_at"]), self.assertRaisesRegex(approval.Refusal, "approval_inactive"):
            execution.record("check", raw=request)
        self.assertEqual(execution.record("revoke", rid=req["request_id"])["status"], "revoked")
        with self.assertRaisesRegex(approval.Refusal, "approval_revoked"):
            execution.record("check", raw=request)
        with self.assertRaisesRegex(approval.Refusal, "approval_revoked"):
            execution.record("publish", raw=raw, signature=sig)

    def test_approval_only_format_key_namespace_and_store_cannot_cross(self):
        raw = self.collect()
        key, db = self.fixture_host()
        execution.record("init")
        other = self.root / "other"
        other.mkdir()
        wrong_key, _ = operator.fixture_signer(other)
        for signer, namespace in ((key, approval.NAMESPACE), (wrong_key, execution.NAMESPACE)):
            with self.assertRaisesRegex(approval.Refusal, "invalid_signature"):
                execution.record("publish", raw=raw, signature=operator.sign(signer, raw, namespace))
        for changes in ({"format": approval.NAMESPACE},
                        {"policy": dict(self.policy, observation_digest="sha256:" + "0"*64)}):
            altered = approval.encode(dict(json.loads(raw), **changes))
            with self.assertRaises(approval.Refusal):
                execution.record("publish", raw=altered, signature=operator.sign(key, altered, execution.NAMESPACE))
        db.rename(self.root / "unused-execution-store")
        approval.initialize(db, self.marker)
        with self.assertRaisesRegex(approval.Refusal, "wrong_store"):
            execution.record("revoke", rid="2"*32)

    def test_changed_admin_observation_invalidates_signed_snapshot(self):
        raw = self.collect()
        key, _ = self.fixture_host()
        execution.record("init")
        sig = operator.sign(key, raw, execution.NAMESPACE)
        self.obs["apps"]["backend"]["container_id"] = "9"*64
        observed = approval.encode(self.obs)
        path = execution.CONFIG / "observation.json"
        path.chmod(0o600)
        path.write_bytes(observed)
        path.chmod(0o444)
        with self.assertRaisesRegex(approval.Refusal, "observation_mismatch"):
            execution.record("publish", raw=raw, signature=sig)
        # Even a valid refreshed local snapshot cannot silently refresh the old signed policy.
        policy = execution.CONFIG / "policy.json"
        policy.chmod(0o600)
        policy.write_bytes(approval.encode(dict(self.policy, observation_digest=execution.digest(observed))))
        policy.chmod(0o444)
        with self.assertRaisesRegex(approval.Refusal, "policy_mismatch"):
            execution.record("publish", raw=raw, signature=sig)


class TargetTests(unittest.TestCase):
    def test_fixed_topology_and_digest_only_inputs(self):
        compose = (execution.DEPLOY / "rehearsal/compose.yaml").read_text()
        self.assertTrue(compose.startswith("name: mortis-ai-rehearsal\n"))
        self.assertEqual(set(re.findall(r"\$\{(\w+):\?", compose)),
                         {"DB_PASSWORD", "CADDY_SHA256", "POSTGRES_SHA256", "BACKEND_SHA256", "FRONTEND_SHA256"})
        self.assertEqual(compose.count("    pull_policy: never"), 5)
        self.assertEqual(compose.count("    platform: linux/amd64"), 5)
        self.assertEqual(compose.count("    ports:"), 1)
        self.assertIn('    ports:\n      - "127.0.0.1:443:443"', compose)
        self.assertNotRegex(compose, r"mortis_ai_production|mortis-ai-production|external:|network_mode:|privileged:")
        self.assertIn("DB_NAME: mortis_ai_rehearsal", compose)
        self.assertIn("POSTGRES_DB: mortis_ai_rehearsal", compose)
        self.assertIn("--confirm-database=postgres:5432/mortis_ai_rehearsal", compose)
        self.assertIn("--installation-command=status", compose)
        self.assertIn("  database:\n    internal: true", compose)
        self.assertIn("  provider_egress:\n    internal: true", compose)
        self.assertIn("volumes:\n  postgres_data: {}\n  portraits: {}\n  caddy_data: {}\n  caddy_config: {}", compose)
        env = (execution.DEPLOY / "rehearsal/.env.example").read_text()
        self.assertTrue(all(line.endswith("=") for line in env.splitlines() if line and not line.startswith("#")))

    def test_health_checks_and_tls_identity(self):
        prod = (execution.DEPLOY / "compose.yaml").read_text()
        rehearsal = (execution.DEPLOY / "rehearsal/compose.yaml").read_text()
        checks = r"(?m)^    healthcheck:\n(?:^      .*\n)+"
        self.assertEqual(len(re.findall(checks, rehearsal)), 3)
        self.assertEqual(re.findall(checks, rehearsal), re.findall(checks, prod))
        self.assertIn("PUBLIC_ORIGIN: https://mortis-rehearsal.test", rehearsal)
        caddy = (execution.DEPLOY / "rehearsal/Caddyfile").read_text()
        self.assertIn("mortis-rehearsal.test {", caddy)
        self.assertIn("tls /etc/caddy/rehearsal-tls/server.pem /etc/caddy/rehearsal-tls/server-key.pem", caddy)
        self.assertIn("reverse_proxy frontend:3000", caddy)

    def test_physical_identity_and_independent_execution_marker(self):
        with patch.object(execution.pwd, "getpwnam") as user, patch.object(os, "getuid", return_value=1234), \
             patch.object(os, "geteuid", return_value=1234), patch.object(os, "uname") as uname, \
             patch.object(approval, "check_instance") as physical, patch.object(approval, "check_directory"), \
             patch.object(approval, "read_file") as marker:
            user.side_effect = lambda name: SimpleNamespace(pw_uid=1234 if name == "m24execapprove" else 1001)
            uname.return_value.nodename = execution.HOST
            marker.return_value = (execution.PHYSICAL + "\n").encode()
            with self.assertRaisesRegex(approval.Refusal, "invalid_execution_target"):
                execution.host_marker()
            marker.return_value = b"rehearsal-" + b"1"*32 + b"\n"
            self.assertEqual(execution.host_marker().encode()+b"\n", marker.return_value)
            physical.assert_called_with(execution.PHYSICAL)
            uname.return_value.nodename = "mortis-ai-prod-01"
            with self.assertRaisesRegex(approval.Refusal, "wrong_host"):
                execution.host_marker()
