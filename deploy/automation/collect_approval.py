"""Workstation collector. Produce evidence for a separate, interactive operator signature."""
from datetime import datetime
import importlib.util
import json
import os
from pathlib import Path
import secrets
import sys
import time

from . import operator_approval as approval
from . import rehearsal_request as admission

_spec = importlib.util.spec_from_file_location(
    "published_release", Path(__file__).resolve().parents[1] / "scripts/verify-published-release.py")
release = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(release)


def collect(github, registry, policy, pub, attempt, sha, verifier, verifier_attempt, scope, mode, ttl):
    approval.validate_policy(policy)
    decision = _verified_decision(github, registry, policy, pub, attempt, sha, verifier, verifier_attempt,
                                  scope, mode, ttl, approval.NAMESPACE)
    raw = approval.encode(decision)
    approval.validate_decision(raw, policy, int(time.time()))
    return raw


def _verified_decision(github, registry, policy, pub, attempt, sha, verifier, verifier_attempt, scope, mode,
                       ttl, namespace):
    for number in (pub, attempt, verifier, verifier_attempt):
        admission.require(admission.matches(number, r"[1-9][0-9]{0,18}") and approval.valid_number(int(number)),
                          "invalid_selector")
    admission.require(admission.matches(ttl, r"[1-9][0-9]{0,3}")
                      and int(ttl) <= admission.MAX_APPROVAL_SECONDS, "invalid_expiry")
    evidence = release.collect_evidence(github, registry, pub, attempt, sha, scope, mode)
    repo_id = policy["repository_id"]
    admission.require(evidence["repository_id"] == repo_id, "repository_mismatch")
    with release.checking("Verifier evidence"):
        vid, vat = int(verifier), int(verifier_attempt)
        code_sha = policy["verifier_sha"]
        observed = release.check_dispatch(github, vid, vat, code_sha, "deploy-production.yml")
        admission.require(observed == repo_id, "repository_mismatch")
        artifact, archive = release.get_artifact(github, vid, f"verified-{vid}-{vat}", code_sha, repo_id)
        proof = release.parse_object(release.read_member(archive, "verification.json"))
        record = release.verification_record(evidence, pub, attempt, sha, scope, mode)
        admission.require(approval.encode(proof) == approval.encode(record), "verification_record_mismatch")
    now = int(time.time())
    expires = min(int(datetime.fromisoformat(item["expires_at"].replace("Z", "+00:00")).timestamp())
                  for item in (artifact, evidence["artifact"]))
    request = {k: v for k, v in record.items() if k not in ("repository_id", "ci")}
    request.update(request_id=secrets.token_hex(16), target=policy["target"], issued_at=now,
                   expires_at=min(now + int(ttl), expires), verifier_run_id=vid,
                   verifier_attempt=vat, verifier_sha=code_sha)
    return {"format": namespace, "policy": policy, "request": request,
            "ci": record["ci"], "artifact_expires_at": expires,
            "verification_artifact": {"id": artifact["id"], "digest": artifact["digest"]},
            "manifest": evidence["manifest"].decode("utf-8")}


def main(args):
    try:
        admission.require(len(args) == 10, "invalid_arguments")
        policy_path, output, *selectors = args
        policy = approval.object_from(approval.read_file(policy_path, approval.LIMIT))
        token, actor = os.environ["GH_TOKEN"], os.environ["GITHUB_ACTOR"]
        admission.require(bool(token and actor), "missing_read_credentials")
        raw = collect(release.GitHub(token), release.Registry(actor, token), policy, *selectors)
        with os.fdopen(os.open(output, os.O_CREAT | os.O_WRONLY | os.O_EXCL, 0o600), "wb") as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        decision = approval.object_from(raw)
        request = decision["request"]
        desired = {s: request[s + "_image"] if request["scope"] in ("full", s) else ref
                   for s, ref in policy["baseline"].items()}
        print(json.dumps({"status": "ready_for_review", "request": request, "baseline": policy["baseline"],
                          "effective_pair": desired, "contract_digest": policy["contract_digest"],
                          "decision_digest": release.digest_of(raw)}, sort_keys=True))
        return 0
    except admission.Refusal as error:
        print(json.dumps({"status": "refused", "reason": str(error)}))
    except release.Refused as error:
        # The Phase 1 verifier uses only fixed stage labels and validated values.
        print(json.dumps({"status": "refused", "reason": str(error)}))
    except Exception:
        print('{"status":"refused","reason":"collection_unavailable"}')
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
