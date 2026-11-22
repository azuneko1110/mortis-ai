# One-request xAI diagnostics

Use either standalone runner to check whether one client can complete a minimal xAI
Responses API request with a dedicated test credential. Each runner needs independent
approval. Both bypass Spring, the database, character prompts and the
[Expression Guidance evaluation](../EXPRESSION_EVALUATION.md).

## Frozen request

Both clients POST to `https://api.x.ai/v1/responses`. The body is exactly this
UTF-8 line, excluding the trailing newline:

```text
{"model":"grok-4.7","input":"Reply with exactly: OK","max_output_tokens":64}
```

SHA-256: `b2ae171138f1be5686dae8b806031f4ada0aa4f9da11e4b5ddcf35bb85393755`.
Both set Content-Type and bearer authorization explicitly. The three-field request
uses non-streaming output and provider-default storage. It omits tools, history,
sampling and reasoning overrides. Provider references: [Responses API](https://docs.x.ai/developers/rest-api-reference/inference/responses),
[text generation](https://docs.x.ai/developers/model-capabilities/text/generate-text) and [grok-4.7](https://docs.x.ai/developers/models/grok-4.7).

## Python

The [Python runner](../scripts/xai_one_request_diagnostic.py) uses standard-library
`http.client.HTTPSConnection` with a 120-second socket timeout. Its approval binds
the script SHA-256 as well as the request, Git revision and output path. Private
operator preparation supplies the template. From the repository root, run the
[loopback tests](../scripts/test_xai_one_request_diagnostic.py) with:

```sh
python3 -B -m unittest discover -s backend/scripts -p test_xai_one_request_diagnostic.py -v
```

After separate approval, its live entry point is
`python3 -B backend/scripts/xai_one_request_diagnostic.py --approval /absolute/private/approved.json`.

## Java

The [Java runner](../scripts/JavaXaiDiagnostic.java) selects HTTP/1.1 explicitly
and waits in the foreground for one async send, with a 120-second deadline covering
the response body. Use JDK 25 and the three reviewed, cached Jackson jars. Follow
the private operator instructions for the exact classpath and compilation into a
private build directory. Maven is unnecessary. Compile the
[loopback test](../scripts/JavaXaiDiagnosticTest.java) separately with
`--add-modules jdk.httpserver`.

From the repository root, the compiled main class accepts
`JavaXaiDiagnostic --template /absolute/private/new-result` to print an unapproved
template offline. Java additionally binds the HTTP version, source SHA-256, both
runtime class hashes and the jar hashes. Live execution uses the same reviewed
classpath with `JavaXaiDiagnostic --approval /absolute/private/approved.json`.
Supply both JVM properties before the class name:

- `-Djdk.httpclient.disableRetryConnect=true`
- `-Djdk.httpclient.enableAllMethodRetry=false`

Leave `jdk.httpclient.HttpClient.log` and `javax.net.debug` unset to keep
HTTP and TLS debugging disabled. See the [JDK HTTP client properties](https://docs.oracle.com/en/java/javase/25/docs/api/java.net.http/module-summary.html).

## Approval and evidence

- Approve one attempt for the exact endpoint, model, synthetic input, 64 visible
  output tokens, reviewed fingerprints and fresh output path. Explicitly accept
  provider-default storage and uncertain reasoning charges with no guaranteed
  USD cap. A revision or fingerprint change requires fresh review and approval.
- Use hidden input per the private operator instructions for the dedicated
  non-production `mortis-ai-test` key. Both runners read only
  `XAI_EVALUATION_API_KEY`, after validating approval. They require `xai-`
  followed by at least one printable, non-whitespace ASCII character. Verify the
  team, key status, expiry, model access and billing privately in the console.
  Keep the key out of commands, approval files and logs.
- Use a private, operator-owned approval file and existing private, owned output
  parent. The canonical absolute run directory must be new. Each runner creates it
  exclusively (0700) and writes `attempt.json` (0600) before network activity.
  A reservation consumes the attempt even on rejection, timeout or interruption.
  It cannot prove remote receipt or billing. Preserve every record, including a
  lone reservation. Neither runner redirects, retries, repairs, resumes, switches
  models or requests a continuation.

## Read the result

Inspect the exclusive 0600 result with
`python3 -B -m json.tool /absolute/private/new-result/result.json`.

HTTP 200 with a matching model and completed status establishes that this client,
credential and minimal body worked for that request. Production SSE, the full
evaluation payload, Maven credential inheritance and Java’s default protocol
negotiation remain outside its scope. HTTP 400 establishes rejection of the
minimal request. A 401, 403 or 404 narrows investigation to authentication,
permissions or endpoint/model availability respectively.

Both clients bound bodies to 2 MiB for HTTP 200 and 16 KiB otherwise, reading at
most one extra byte to detect overflow. Saved errors contain a status/category,
body parse state and recognition flags. Only allowlisted codes, known request
parameters and validated request IDs are retained. Raw errors, sensitive headers,
generated text and reasoning are excluded. Missing usage or cost means **unknown**.
A reported USD figure applies only to that request.
