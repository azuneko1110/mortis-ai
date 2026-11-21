# Isolated one-request Java xAI diagnostic

`scripts/JavaXaiDiagnostic.java` is an isolated command-line diagnostic using
`java.net.http.HttpClient`. It does not import application code, start Spring, use
Maven, access a database, or change the production provider or transport.

The exact UTF-8 request bytes, without a trailing newline, are:

```json
{"model":"grok-4.7","input":"Reply with exactly: OK","max_output_tokens":64}
```

SHA-256: `b2ae171138f1be5686dae8b806031f4ada0aa4f9da11e4b5ddcf35bb85393755`.
This matches the reviewed successful Python request. Endpoint:
`https://api.x.ai/v1/responses`. No streaming, storage, tools, system instructions,
character data, history, sampling/reasoning overrides or continuation fields are sent.
The provider's storage default applies to synthetic data. The visible cap does not
bound reasoning charges. The previous reported USD 0.001006 is not a cost ceiling.

Only Content-Type and Authorization are set explicitly. Java supplies normal HTTP
headers such as Host, Content-Length and User-Agent. HTTP/1.1 is selected explicitly
to match Python; production Java's default HTTP/2 negotiation remains untested.
Redirects are disabled and there is no authenticator, application retry loop,
repair, fallback or continuation. Runtime gates require:

- `-Djdk.httpclient.disableRetryConnect=true`
- `-Djdk.httpclient.enableAllMethodRetry=false`

These JDK properties disable connection retries and non-idempotent retries:
https://docs.oracle.com/en/java/javase/25/docs/api/java.net.http/module-summary.html
HTTP/SSL debug logging properties must also be absent. Only
`XAI_EVALUATION_API_KEY` is read, after approval validation. Basic prefix/ASCII/
whitespace checks never print or persist its value; they do not prove provider-side
identity or permissions. There is no fallback to application credentials.

Compilation uses the installed JDK 25 and three existing cached Jackson jars for
bounded JSON parsing. No packages are downloaded and no Maven command is required.
Compile runtime classes to a private build directory; compile
`scripts/JavaXaiDiagnosticTest.java` separately with `--add-modules jdk.httpserver`.
The test program uses only loopback fixtures with a fixed synthetic key. It covers
the exact wire hash, authentication/header construction without printing it,
sanitization, malformed/oversized responses, one consumed failed attempt, no redirect
or retry, credential gates, fingerprint checks and output reuse protection.

`JavaXaiDiagnostic --template /absolute/private/new-result` only prints a false
approval template. It never reads credentials or creates an HTTP client. It pins
the Git revision, source hash, compiled class hashes, dependency hashes and request
hash. Local uncommitted source is bound by source/class hashes; the Git revision is
provenance. Source changes, commits, recompilation differences or dependency changes
require fresh review/preparation and independent approval.

Execution requires a new private owned approval and output parent, with explicit
informed-cost, dedicated non-production key and default-storage acknowledgments.
`--approval /absolute/private/approved.json` is the only live CLI entry. It creates
the output directory exclusively with mode 0700 and writes an exclusive 0600 attempt
reservation before constructing the client. One dispatch consumes its allowance
even on connection failure, rejection, timeout or interruption. Never reuse or reset
the directory or approval. Both previous evaluations and the Python run stay intact.

The foreground process waits for one async send with a 120-second whole-response
deadline; it does not start a background evaluation job. Response collection is
bounded to 16 KiB plus one byte on rejection, or 2 MiB plus one byte on HTTP 200.
The overflow byte identifies oversized bodies; the subscriber cancels excess input.
No raw body, free-form error, credential, sensitive header, prompt, output text or
reasoning is saved. Records contain only safe status/outcome/protocol values,
closed diagnostic flags, allowlisted code/parameter/validated request ID, numeric
usage and reported costs when available. Unknown fields are discarded. Missing
usage/cost means unknown, not zero. An interrupted attempt may have only attempt.json;
it is still consumed and must be preserved.

Use the separately prepared private operator instructions for exact compilation,
approval and hidden-input zsh commands. Preparation does not authorize execution.
Inspect new results read-only with `python3 -B -m json.tool /private/new-result/result.json`.

HTTP 200 with matching completed metadata establishes the isolated Java HTTP/1.1
path can work with the minimal body and that credential at that time. It does not
validate the production SSE parser, Maven credential inheritance, default HTTP/2 or
the full evaluation payload. Another HTTP 400 reproduces rejection without Mortis
prompts/extra options; it still does not prove why the earlier requests failed.
No outcome authorizes another request.
