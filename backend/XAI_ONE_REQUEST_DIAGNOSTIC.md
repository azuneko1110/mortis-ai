# One-request xAI diagnostic

This standalone Python standard-library runner makes at most one explicitly approved
inference dispatch. It imports no Mortis application code and uses no database,
character, history, expression guidance or scorer. Preparation and unit tests make
no live provider requests. This is separate from both failed six-case evaluations.

The entire UTF-8 JSON request is:

```json
{"model":"grok-4.7","input":"Reply with exactly: OK","max_output_tokens":64}
```

Endpoint: `POST https://api.x.ai/v1/responses`. Non-streaming and provider storage
use documented defaults. Tools, system messages, sampling/reasoning overrides,
continuations and background options are omitted. Only synthetic content is sent.
The 64-token visible-output limit is a positive integer under the documented
`max_output_tokens` contract; the documentation does not publish a model-specific
minimum. Live acceptance remains unverified. Reasoning is not bounded by this cap,
and total USD charges have no guaranteed ceiling.

Official references reviewed during preparation:

- https://docs.x.ai/developers/model-capabilities/text/generate-text
- https://docs.x.ai/developers/rest-api-reference/inference/responses
- https://docs.x.ai/developers/models/grok-4.7

Run offline tests with `python3 -B -m unittest discover -s backend/scripts -p
test_xai_one_request_diagnostic.py -v` from the repository root. All HTTP fixtures
bind only to loopback; fixture credentials are synthetic. No new dependencies.

Live execution requires a private, fresh approval file containing explicit informed
cost approval, one attempt, 64 visible tokens, the exact source Git revision, script
SHA-256, request SHA-256, dedicated non-production key attestation and acceptance of
provider-default storage for the synthetic request. The Git revision is provenance;
the script hash binds the exact reviewed implementation, including uncommitted local
changes. Any script or revision change invalidates the approval.

The runner reads only `XAI_EVALUATION_API_KEY`, after approval validation; there is
no fallback to application credentials. Key input checks do not prove provider-side
validity or permissions. Verify the dedicated `mortis-ai-test` key's team, enabled
state, expiry, endpoint/model ACLs and billing privately in the console.

The output parent must be private and owned by the operator. The run directory is
created exclusively with mode 0700. `attempt.json` reserves one allowance before
network activity; `result.json` records safe outcomes. Both files use exclusive 0600
creation. Failed, timed-out and uncertain attempts cannot be resumed. Never delete,
overwrite or move records to bypass the gate. Authorization is one-shot, including
failures, with no redirects, retries, repairs, fallback models or continuations.

Only status, booleans/enums, bounded numeric usage and reported USD cost are saved.
On HTTP rejection, diagnostics retain closed-vocabulary codes/parameters and validated
request IDs. Body parse state and field-recognition flags distinguish omission from
unrecognized data without retaining that data. Raw error bodies, free-form messages,
authorization headers, API keys, prompts, response text and reasoning are never saved.
Missing usage or cost means unknown, not zero. Response status/model surprises stop
after the same single request. No account/billing API, follow-up polling or repair.

After explicit approval, invoke `python3 -B backend/scripts/xai_one_request_diagnostic.py
--approval /absolute/private/approved.json`. Exact private operator instructions and
the unapproved template are generated separately for the reviewed source. Do not run
that command during preparation. Inspect only the new `result.json` with
`python3 -m json.tool /absolute/private/new-output/result.json`; this is read-only.

A completed minimal response establishes that the credential/account, model and
endpoint can work with this simpler request at that time. It does not identify which
of the removed options or prior prompt caused the earlier failures. Another HTTP 400
makes the Mortis-specific prompts and removed options unnecessary to reproduce a
rejection, but does not identify the remaining credential/provider cause. HTTP 401,
403 or 404 provides a more specific status signal. No outcome authorizes a second
request. Preserve both previous evaluations and their approvals unchanged.
