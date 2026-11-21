#!/usr/bin/env python3
"""Explicitly approved, one-shot synthetic diagnostic. Standard library only; no app imports."""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import subprocess
from decimal import Decimal

ENDPOINT = "https://api.x.ai/v1/responses"
REQUEST = {"model": "grok-4.7", "input": "Reply with exactly: OK", "max_output_tokens": 64}
WIRE = json.dumps(REQUEST, separators=(",", ":")).encode("utf-8")
READ_LIMIT = 2 * 1024 * 1024
ERROR_LIMIT = 16384
CODES = frozenset(("unauthenticated", "invalid_api_key", "authentication_error", "permission_denied",
    "insufficient_permissions", "model_not_found", "model_not_available", "deadline_exceeded",
    "invalid_argument", "invalid_request_error", "resource_exhausted", "rate_limit_exceeded",
    "insufficient_credits", "insufficient_quota", "credit_balance_exhausted", "no_credits", "billing_hard_limit_reached"))
PARAMETERS = frozenset(REQUEST)
ID = re.compile(r"(?:req_)?(?:[0-9a-fA-F]{32}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})")
NUMBERS = frozenset(("input_tokens", "output_tokens", "total_tokens", "cost_in_usd_ticks",
                     "num_sources_used", "num_server_side_tools_used"))


class Stop(Exception):
    """Only constant, non-sensitive descriptions are passed to this exception."""


def require(condition, message):
    if not condition:
        raise Stop(message)


def revision():
    return subprocess.check_output(["git", "rev-parse", "HEAD"],
        cwd=Path(__file__).resolve().parents[2], stderr=subprocess.DEVNULL, text=True).strip()


def fingerprint():
    return hashlib.sha256(Path(__file__).read_bytes()).hexdigest()


def template(directory):
    return dict(approved=False, mode="informed-cost", provider="xai", model="grok-4.7",
        endpoint=ENDPOINT, maxAttempts=1, maxVisibleOutputTokens=64, syntheticOnly=True,
        keyName="mortis-ai-test", dedicatedNonProductionKey=False,
        acknowledgeUncertainReasoningCharges=False, acknowledgeNoGuaranteedUsdLimit=False,
        acknowledgeProviderDefaultStorage=False, sourceRevision=revision(), scriptSha256=fingerprint(),
        requestSha256=hashlib.sha256(WIRE).hexdigest(), outputDirectory=str(directory))


def duplicate_checked(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "Duplicate JSON fields are not allowed.")
        result[key] = value
    return result


def load_json(path):
    try:
        return json.loads(Path(path).read_bytes(), object_pairs_hook=duplicate_checked)
    except (ValueError, OSError, Stop, RecursionError):
        raise Stop("Invalid or missing JSON document.") from None


def approved(path):
    path = Path(path)
    try:
        require(not path.is_symlink() and path.stat().st_uid == os.getuid()
                and path.stat().st_mode & 0o077 == 0, "Approval must be a private owned file.")
        actual = load_json(path)
        require(type(actual) is dict and type(actual.get("outputDirectory")) is str, "Invalid approval.")
        directory = Path(actual["outputDirectory"])
        require(directory.is_absolute() and directory == directory.resolve(), "Output must be an absolute canonical path.")
        expected = template(directory)
        for field in ("approved", "dedicatedNonProductionKey", "acknowledgeUncertainReasoningCharges",
                      "acknowledgeNoGuaranteedUsdLimit", "acknowledgeProviderDefaultStorage"):
            expected[field] = True
        # Comparing JSON encodings also distinguishes true, 1 and 1.0.
        require(json.dumps(actual, sort_keys=True) == json.dumps(expected, sort_keys=True),
                "Approval does not match reviewed source, request, scope or explicit acknowledgments.")
        parent = directory.parent.stat()
        require(directory.parent.is_dir() and parent.st_uid == os.getuid() and parent.st_mode & 0o077 == 0,
                "Output parent must be an existing private owned directory.")
        require(not directory.exists() and not directory.is_symlink(), "Output already exists; never reuse a run.")
        return directory
    except (OSError, ValueError, TypeError):
        raise Stop("Invalid approval or output location.") from None


def write_new(path, value):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as stream:
        stream.write(json.dumps(value, indent=2, sort_keys=True) + "\n")


def parse_body(raw, oversized):
    if oversized:
        return {}, "oversized"
    if not raw:
        return {}, "empty"
    try:
        value = json.loads(raw, object_pairs_hook=duplicate_checked)
        return (value, "object") if type(value) is dict else ({}, "non_object")
    except (ValueError, Stop, RecursionError):
        return {}, "malformed"


def field_state(value, recognized):
    return "absent" if value is None else "recognized" if recognized else "discarded"


def error_metadata(status, body, headers, body_kind):
    error = body.get("error") if type(body.get("error")) is dict else body
    code = error.get("code")
    canonical = code.lower() if type(code) is str else None
    parameter = error.get("param")
    recognized_parameter = type(parameter) is str and parameter in PARAMETERS
    ids = [value for key, value in headers if key.lower() == "x-request-id"]
    valid_id = len(ids) == 1 and type(ids[0]) is str and ID.fullmatch(ids[0]) is not None
    category = {401: "authentication", 403: "permissionDenied", 404: "modelUnavailable",
                402: "quotaExceeded", 429: "rateLimited", 400: "providerRequest", 422: "providerRequest"}.get(status, "providerUnavailable")
    result = dict(httpStatus=status, category=category, bodyKind=body_kind,
        codeState=field_state(code, canonical in CODES), parameterState=field_state(parameter, recognized_parameter),
        requestIdState="absent" if not ids else "recognized" if valid_id else "discarded")
    if canonical in CODES:
        result["providerCode"] = canonical
    if recognized_parameter:
        result["rejectedParameter"] = parameter
    if valid_id:
        result["requestId"] = ids[0]
    return result


def usage_metadata(body):
    source = body.get("usage")
    if type(source) is not dict:
        return {}
    result = {}
    def safe_number(value):
        return type(value) is int and 0 <= value <= 2**63 - 1
    for field in NUMBERS:
        if safe_number(source.get(field)):
            result[field] = source[field]
    for name, allowed in (("input_tokens_details", ("cached_tokens",)),
                          ("output_tokens_details", ("reasoning_tokens",))):
        details = source.get(name)
        if type(details) is dict:
            safe = {key: details[key] for key in allowed if safe_number(details.get(key))}
            if safe:
                result[name] = safe
    return result


def run(path, connection_factory=None):
    directory = approved(path)  # Do not access the credential before approval validation.
    key = os.environ.get("XAI_EVALUATION_API_KEY", "")
    require(key.startswith("xai-") and len(key) > 4 and key.isascii()
            and all(33 <= ord(char) <= 126 for char in key), "Missing or malformed dedicated evaluation credential.")
    # Exclusive directory is the cross-process, persistent one-attempt gate.
    try:
        directory.mkdir(mode=0o700)
    except OSError:
        raise Stop("Output cannot be created exclusively; no dispatch allowed.") from None
    write_new(directory / "attempt.json", dict(attemptConsumed=True, attempts=1,
        requestSha256=hashlib.sha256(WIRE).hexdigest(), scriptSha256=fingerprint(), sourceRevision=revision()))
    result = dict(attemptConsumed=True, attempts=1, outcome="transport_failure", usageAvailable=False,
                  reportedCostAvailable=False)
    connection = None
    try:
        connection = connection_factory() if connection_factory else http.client.HTTPSConnection("api.x.ai", timeout=120)
        # One request(), no redirect handling, reconnect loop, SDK, repair, or continuation.
        connection.request("POST", "/v1/responses", body=WIRE,
            headers={"Content-Type": "application/json", "Authorization": "Bearer " + key})
        response = connection.getresponse()
        result["httpStatus"] = response.status
        limit = READ_LIMIT if response.status == 200 else ERROR_LIMIT
        raw = response.read(limit + 1)
        body, kind = parse_body(raw, len(raw) > limit)
        result["bodyKind"] = kind
        if response.status != 200:
            result.update(outcome="http_rejection", httpError=error_metadata(response.status, body, response.getheaders(), kind))
        else:
            result["modelMatches"] = body.get("model") == REQUEST["model"]
            status = body.get("status")
            result["responseStatus"] = status if type(status) is str and status in {"completed", "incomplete", "failed", "queued", "in_progress", "cancelled"} else "unrecognized"
            result["usage"] = usage_metadata(body)
            result["usageAvailable"] = bool(result["usage"])
            if "cost_in_usd_ticks" in result["usage"]:
                result["reportedCostAvailable"] = True
                result["reportedCostUsd"] = str(Decimal(result["usage"]["cost_in_usd_ticks"]) / Decimal(10**10))
            result["outcome"] = "completed" if kind == "object" and result["modelMatches"] and status == "completed" else "unexpected_response"
            # Deliberately never persist output text, reasoning, response IDs, or arbitrary fields.
    except (OSError, http.client.HTTPException, ValueError):
        result["outcome"] = "transport_failure"
    finally:
        if connection:
            try:
                connection.close()
            except OSError:
                pass
        write_new(directory / "result.json", result)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--approval", required=True)
    args = parser.parse_args()
    try:
        result = run(args.approval)
    except (Stop, OSError, subprocess.SubprocessError):
        print("Diagnostic refused or could not finish. Preserve files; do not retry without fresh authorization.")
        return 2
    print(json.dumps(result, sort_keys=True))
    return 0 if result["outcome"] == "completed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
