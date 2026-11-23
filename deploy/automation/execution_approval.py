"""A2 evidence API. No transport, command-line entry point, deployment claim or engine."""
import hashlib
import os
from pathlib import Path
import pwd
import re
import time

from . import operator_approval as approval
from . import rehearsal_request as admission
from .rehearsal_request import matches, require


HOST = "m24a-7e7babaf600b"
PHYSICAL = "rehearsal-7e7babaf600b41fb9c02f71664ab6bbe"
NAMESPACE = "mortis-rehearsal-execution-v1"
PRINCIPAL = "rehearsal-execution-operator"
STORE_ID = 0x4D455831  # MEX1; approval-only stores have SQLite application_id 0.
CONFIG = Path("/etc/mortis-rehearsal-execution")
STORE = Path("/var/lib/mortis-rehearsal-execution-approvals")
DEPLOY = Path(__file__).resolve().parents[1]
REVIEWED_FILES = {
    "contract_digest": (DEPLOY / "automation/contracts/REHEARSAL_EXECUTION_V1.md",
                        "sha256:c37f4cc0991052cd42ba9b7f3bf1c64ca67b2bef33fc2a056698459585b1d85f"),
    "compose_digest": (DEPLOY / "rehearsal/compose.yaml",
                       "sha256:ed64f3602f2344b3032d17fb9bf3ab51baad40f478c9395dc14f300c21f83e6a"),
    "caddyfile_digest": (DEPLOY / "rehearsal/Caddyfile",
                         "sha256:46c443c4a9c8f454a7250caeb36ac708afbcc95d271c2f59cc427ba5951e83e7"),
}
POLICY_FIELDS = {"format", "hostname", "physical_target", "observation_digest", "ca_digest",
                 "caddy_image", "postgres_image", *REVIEWED_FILES}
HEALTH_CHECKS = {"backend_tcp", "frontend_204", "postgres_ready", "https_login_200", "pg17_public_complete_v19"}
DATABASE = {"identity": "postgres:5432/mortis_ai_rehearsal", "schema": "public",
            "major": 17, "installation": "COMPLETE", "flyway_version": 19}


def digest(raw):
    return "sha256:" + hashlib.sha256(raw).hexdigest()


def check_target(target):
    require(matches(target, r"rehearsal-[0-9a-f]{32}") and target != PHYSICAL, "invalid_execution_target")


def validate_evidence(policy, marker, observation_raw, now, *, installed=False):
    """Marker and observation are independent admin inputs, never taken from the proposed decision."""
    check_target(marker)
    common = {"target", "repository_id", "verifier_sha", "contract_digest", "baseline"}
    require(isinstance(policy, dict) and set(policy) == common | POLICY_FIELDS, "invalid_execution_policy")
    approval.validate_policy({k: policy[k] for k in common})
    require(policy["format"] == NAMESPACE and policy["hostname"] == HOST and policy["physical_target"] == PHYSICAL
            and policy["target"] == marker and policy["repository_id"] == 1453294300, "execution_policy_mismatch")
    for field, (path, pin) in REVIEWED_FILES.items():
        if installed:
            approval.check_directory(path.parent, 0, 0o755)
        content = approval.read_file(path, approval.LIMIT, owner=0 if installed else None, mode=0o444)
        require(policy[field] == digest(content) == pin, "reviewed_bytes_mismatch")
    require(matches(policy["ca_digest"], admission.DIGEST)
            and matches(policy["caddy_image"], r"docker\.io/library/caddy@" + admission.DIGEST)
            and matches(policy["postgres_image"], r"docker\.io/pgvector/pgvector@" + admission.DIGEST),
            "invalid_execution_policy")

    obs = approval.object_from(observation_raw)
    require(policy["observation_digest"] == digest(observation_raw), "observation_mismatch")
    require(set(obs) == {"kind", "hostname", "physical_target", "target", "observed_at", "apps", "health", "database",
                         "contract_digest", "ca_digest", "caddy_image", "postgres_image",
                         "compose_digest", "caddyfile_digest"}
            and obs["kind"] == "live-admin-observation-v1", "invalid_observation")
    for field in ("hostname", "physical_target", "target", "ca_digest", "caddy_image", "postgres_image", *REVIEWED_FILES):
        require(obs[field] == policy[field], "observation_mismatch")
    observed_at = obs["observed_at"]
    require(approval.valid_number(observed_at) and observed_at <= now < observed_at + admission.MAX_APPROVAL_SECONDS,
            "observation_inactive")
    require(isinstance(obs["health"], dict) and set(obs["health"]) == HEALTH_CHECKS
            and all(value is True for value in obs["health"].values()), "unhealthy_observation")
    require(approval.encode(obs["database"]) == approval.encode(DATABASE), "database_mismatch")
    apps = obs["apps"]
    require(isinstance(apps, dict) and set(apps) == {"frontend", "backend"}, "invalid_observation")
    for service, app in apps.items():
        require(isinstance(app, dict) and set(app) == {"configured", "running", "revision", "image_id", "container_id"}
                and app["configured"] == app["running"] == policy["baseline"][service]
                and matches(app["revision"], r"[0-9a-f]{40}") and matches(app["image_id"], admission.DIGEST)
                and matches(app["container_id"], r"[0-9a-f]{64}"), "baseline_mismatch")
    require(apps["frontend"]["container_id"] != apps["backend"]["container_id"], "invalid_observation")
    return observed_at


def collect(github, registry, policy, marker, observation_raw, pub, attempt, sha, verifier, verifier_attempt,
            scope, mode, ttl):
    """Workstation API for reviewed policy and exact observation bytes from the separate admin channel."""
    from . import collect_approval as collector  # Network verifier is workstation-only.

    observed_at = validate_evidence(policy, marker, observation_raw, int(time.time()))
    decision = collector._verified_decision(github, registry, policy, pub, attempt, sha, verifier, verifier_attempt,
                                            scope, mode, ttl, NAMESPACE)
    request = decision["request"]
    request["expires_at"] = min(request["expires_at"], observed_at + admission.MAX_APPROVAL_SECONDS)
    raw = approval.encode(decision)
    approval._validate_decision(raw, policy, int(time.time()), NAMESPACE)
    return raw


def host_marker():
    uid = pwd.getpwnam("m24execapprove").pw_uid
    require(os.geteuid() == os.getuid() == uid and uid != 0 and all(
        uid != pwd.getpwnam(other).pw_uid for other in ("m24approve", "m24wire", "m24work")), "wrong_identity")
    require(os.uname().nodename == HOST, "wrong_host")
    approval.check_instance(PHYSICAL)
    approval.check_directory(CONFIG, 0, 0o755)
    approval.check_directory(STORE, uid, 0o700)
    raw = approval.read_file(CONFIG / "execution-target", 128, owner=0, mode=0o444)
    require(re.fullmatch(rb"rehearsal-[0-9a-f]{32}\n", raw), "invalid_execution_target")
    target = raw[:-1].decode("ascii")
    check_target(target)
    return target


def record(action, *, raw=b"", signature=b"", rid=None):
    """Host-local publication, matching and revocation only. No caller-selectable paths."""
    target = host_marker()
    path = STORE / "approvals.sqlite"
    signers = CONFIG / "allowed_signers"
    if action == "init":
        approval._initialize(path, target, STORE_ID)
        return {"status": "initialized", "target": target}
    if action == "revoke":
        # Withdrawing an ID must still work after expiry, observation replacement or key withdrawal.
        return approval._operate(path, {"target": target}, signers, action, rid=rid, validate=None,
                                 principal=PRINCIPAL, namespace=NAMESPACE, application_id=STORE_ID)
    require(action in ("publish", "check"), "unknown_action")
    pin = approval.read_file(signers, 4096, owner=0, mode=0o444)
    require(re.fullmatch(rb"rehearsal-execution-operator ssh-ed25519 [A-Za-z0-9+/]{68}\n?", pin),
            "invalid_signer_policy")
    policy = approval.object_from(approval.read_file(CONFIG / "policy.json", approval.LIMIT, owner=0, mode=0o444))
    observation = approval.read_file(CONFIG / "observation.json", approval.LIMIT, owner=0, mode=0o444)

    def validate(decision, current_policy, now):
        observed_at = validate_evidence(current_policy, target, observation, now, installed=True)
        req = approval._validate_decision(decision, current_policy, now, NAMESPACE)
        require(observed_at <= req["issued_at"] and req["expires_at"] <= observed_at + admission.MAX_APPROVAL_SECONDS,
                "observation_inactive")
        return req

    require(policy.get("target") == target, "execution_policy_mismatch")
    return approval._operate(path, policy, signers, action, raw=raw, signature=signature, rid=rid, validate=validate,
                             principal=PRINCIPAL, namespace=NAMESPACE, application_id=STORE_ID)
