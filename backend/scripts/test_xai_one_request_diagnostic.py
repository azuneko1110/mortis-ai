"""Offline tests: all HTTP requests target a disposable loopback server."""
import contextlib
import http.client
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("diagnostic", Path(__file__).with_name("xai_one_request_diagnostic.py"))
diagnostic = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(diagnostic)
SECRET = "xai-SYNTHETIC_TEST_ONLY_NOT_A_REAL_KEY"
PRIVATE = "SYNTHETIC_PRIVATE_PROMPT_USER_TEXT_PROVIDER_CONTENT"
ID = "12345678-1234-1234-1234-123456789abc"


@contextlib.contextmanager
def provider(status, body, headers=()):
    requests = []
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            requests.append((self.path, json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
            self.send_response(status)
            for key, value in headers:
                self.send_header(key, value)
            self.end_headers()
            self.wfile.write(body)
        def log_message(self, *_):
            pass
    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever)
    thread.start()
    try:
        yield requests, lambda: http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=5)
    finally:
        server.shutdown()
        thread.join()
        server.server_close()


class OneRequestDiagnosticTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        self.output = self.root / "new-output"
        self.approval = self.root / "approval.json"
        self.rev = patch.object(diagnostic, "revision", return_value="a" * 40)
        self.rev.start()
        self.addCleanup(self.rev.stop)
        self.value = diagnostic.template(self.output)
        for field in ("approved", "dedicatedNonProductionKey", "acknowledgeUncertainReasoningCharges",
                      "acknowledgeNoGuaranteedUsdLimit", "acknowledgeProviderDefaultStorage"):
            self.value[field] = True
        self.save()
        self.env = patch.dict(os.environ, {"XAI_EVALUATION_API_KEY": SECRET}, clear=True)
        self.env.start()
        self.addCleanup(self.env.stop)

    def save(self):
        self.approval.write_text(json.dumps(self.value))
        self.approval.chmod(0o600)

    def test_exact_three_field_minimal_request_and_safe_success_usage(self):
        body = json.dumps(dict(model="grok-4.7", status="completed", output=[{"text": PRIVATE}],
            usage=dict(input_tokens=10, output_tokens=100, total_tokens=110,
                output_tokens_details=dict(reasoning_tokens=98, content=PRIVATE),
                cost_in_usd_ticks=123456, unknown=SECRET), secret=SECRET)).encode()
        with provider(200, body) as (requests, factory):
            result = diagnostic.run(self.approval, factory)
        self.assertEqual(requests, [("/v1/responses", {"model": "grok-4.7", "input": "Reply with exactly: OK", "max_output_tokens": 64})])
        self.assertEqual(result["outcome"], "completed")
        self.assertEqual(result["reportedCostUsd"], "0.0000123456")
        self.assertEqual(result["usage"]["output_tokens_details"], {"reasoning_tokens": 98})
        self.assertNotIn(SECRET, (self.output / "result.json").read_text())
        self.assertNotIn(PRIVATE, (self.output / "result.json").read_text())
        self.assertEqual(self.output.stat().st_mode & 0o777, 0o700)
        self.assertEqual((self.output / "result.json").stat().st_mode & 0o777, 0o600)

    def test_http400_sanitization_single_dispatch_and_persistent_no_reuse(self):
        body = json.dumps(dict(error=dict(code="INVALID_ARGUMENT", param="max_output_tokens", message=SECRET), prompt=PRIVATE)).encode()
        with provider(400, body, [("x-request-id", ID), ("Authorization", SECRET)]) as (requests, factory):
            result = diagnostic.run(self.approval, factory)
            snapshot = (self.output / "result.json").read_bytes()
            with self.assertRaises(diagnostic.Stop):
                diagnostic.run(self.approval, factory)
            self.assertEqual(len(requests), 1)
            self.assertEqual(snapshot, (self.output / "result.json").read_bytes())
        self.assertEqual(result["attempts"], 1)
        self.assertTrue(result["attemptConsumed"])
        self.assertEqual(result["httpError"]["providerCode"], "invalid_argument")
        self.assertEqual(result["httpError"]["rejectedParameter"], "max_output_tokens")
        self.assertEqual(result["httpError"]["requestId"], ID)
        self.assertNotIn(SECRET, json.dumps(result))
        self.assertNotIn(PRIVATE, json.dumps(result))
        self.assertFalse(result["reportedCostAvailable"])

    def test_non_json_missing_and_oversized_bodies_never_leak(self):
        for index, (body, kind) in enumerate([(b"", "empty"), (SECRET.encode(), "malformed"),
                (b"[]", "non_object"), (b"{}" + b" " * diagnostic.ERROR_LIMIT, "oversized")]):
            with self.subTest(kind=kind):
                self.value["outputDirectory"] = str(self.root / ("run-" + str(index)))
                self.save()
                with provider(400, body) as (requests, factory):
                    result = diagnostic.run(self.approval, factory)
                self.assertEqual(len(requests), 1)
                self.assertEqual(result["bodyKind"], kind)
                self.assertNotIn(SECRET, json.dumps(result))

    def test_unknown_fields_and_message_only_errors_retain_closed_shape_flags(self):
        for body in ({"error": SECRET}, {"code": SECRET, "param": PRIVATE},
                     {"error": {"code": [], "param": {"content": PRIVATE}, "message": SECRET}}):
            parsed, kind = diagnostic.parse_body(json.dumps(body).encode(), False)
            safe = diagnostic.error_metadata(400, parsed, [("x-request-id", SECRET)], kind)
            self.assertNotIn("providerCode", safe)
            self.assertNotIn("rejectedParameter", safe)
            self.assertNotIn("requestId", safe)
            self.assertNotIn(SECRET, json.dumps(safe))
            self.assertNotIn(PRIVATE, json.dumps(safe))

    def test_redirect_is_not_followed(self):
        with provider(302, b"{}", [("Location", "https://api.x.ai/v1/responses")]) as (requests, factory):
            result = diagnostic.run(self.approval, factory)
        self.assertEqual(len(requests), 1)
        self.assertEqual(result["httpStatus"], 302)
        self.assertEqual(result["outcome"], "http_rejection")

    def test_connect_or_timeout_failure_consumes_allowance_without_retry(self):
        calls = []
        def fail():
            calls.append(1)
            raise TimeoutError(SECRET)
        result = diagnostic.run(self.approval, fail)
        with self.assertRaises(diagnostic.Stop):
            diagnostic.run(self.approval, fail)
        self.assertEqual(calls, [1])
        self.assertEqual(result["outcome"], "transport_failure")
        self.assertTrue(result["attemptConsumed"])
        self.assertNotIn(SECRET, json.dumps(result))

    def test_missing_approval_or_any_changed_scope_or_fingerprint_never_dispatches(self):
        original = dict(self.value)
        for key in original:
            with self.subTest(field=key):
                self.value = dict(original)
                self.value.pop(key)
                self.save()
                with patch.object(diagnostic.http.client, "HTTPSConnection") as connection:
                    with self.assertRaises(diagnostic.Stop):
                        diagnostic.run(self.approval)
                    connection.assert_not_called()
        self.assertFalse(self.output.exists())

    def test_approval_false_wrong_types_extra_fields_and_duplicate_fields_fail_closed(self):
        original = dict(self.value)
        variations = [dict(original, approved=False), dict(original, approved=1), dict(original, maxAttempts=1.0),
            dict(original, maxAttempts=2), dict(original, sourceRevision="b" * 40),
            dict(original, scriptSha256="0" * 64), dict(original, requestSha256="0" * 64),
            dict(original, retry=True), dict(original, acknowledgeNoGuaranteedUsdLimit=False)]
        for value in variations:
            self.value = value
            self.save()
            with self.assertRaises(diagnostic.Stop):
                diagnostic.approved(self.approval)
        self.approval.write_text('{"approved":false,"approved":true}')
        with self.assertRaises(diagnostic.Stop):
            diagnostic.approved(self.approval)
        self.assertFalse(self.output.exists())

    def test_only_dedicated_credential_is_used(self):
        with patch.dict(os.environ, {"XAI_API_KEY": SECRET, "OPENAI_API_KEY": SECRET}, clear=True):
            with patch.object(diagnostic.http.client, "HTTPSConnection") as connection:
                with self.assertRaises(diagnostic.Stop):
                    diagnostic.run(self.approval)
                connection.assert_not_called()
        self.assertFalse(self.output.exists())

    def test_unapproved_run_does_not_even_read_the_credential(self):
        self.value["approved"] = False
        self.save()
        with patch.object(diagnostic.os, "environ") as environment:
            with self.assertRaises(diagnostic.Stop):
                diagnostic.run(self.approval)
            environment.get.assert_not_called()
        self.assertFalse(self.output.exists())

    def test_invalid_dedicated_credential_is_rejected_without_exposure(self):
        for key in ("", "wrong-prefix", "xai-", SECRET + " ", SECRET + "\n", "xai-\u200b"):
            with patch.dict(os.environ, {"XAI_EVALUATION_API_KEY": key}, clear=True):
                with self.assertRaises(diagnostic.Stop) as error:
                    diagnostic.run(self.approval)
                self.assertNotIn(SECRET, str(error.exception))
        self.assertFalse(self.output.exists())

    def test_missing_usage_or_unexpected_response_does_not_trigger_more_calls(self):
        with provider(200, b'{"model":"unexpected","status":"completed","output":"PRIVATE"}') as (requests, factory):
            result = diagnostic.run(self.approval, factory)
        self.assertEqual(len(requests), 1)
        self.assertEqual(result["outcome"], "unexpected_response")
        self.assertFalse(result["usageAvailable"])
        self.assertFalse(result["reportedCostAvailable"])
        self.assertNotIn("PRIVATE", json.dumps(result))

    def test_usage_rejects_negative_fractional_boolean_and_unknown_values(self):
        self.assertEqual(diagnostic.usage_metadata({"usage": {"input_tokens": True, "output_tokens": -1,
            "total_tokens": 1.5, "cost_in_usd_ticks": SECRET, "input_tokens_details": {"cached_tokens": PRIVATE},
            "unknown": SECRET}}), {})


if __name__ == "__main__":
    unittest.main()
