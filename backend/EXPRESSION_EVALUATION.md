# Expression Guidance A/B preparation v1

Choose one fixed plan: `EXPRESSION_STYLE_AB_V1` compares three styles in six
cases; [`LIGHT_NOVEL_TAG_CLOSURE_AB_V1`](#fixed-light-novel-tag-closure-comparison)
compares two frozen Light Novel variants. Both require independent plan-specific
approval for live execution. Strict mode requires a verified all-in reservation.
Informed-cost mode requires explicit acceptance of uncertain reasoning-inclusive
charges with no guaranteed USD cap. Example approvals are disabled.

## Exact six cases

[Fixture](src/test/resources/expression/evaluation-v1.json) is the authoritative
synthetic input. Previous guidance is frozen from production
a8e2c45efbe625aab63a58871e7ba15f8ee51e64. The updated variant uses
`ExpressionGuidance` from the reviewed execution revision.

> **Commit hashes.** The revisions cited in this document, in the evaluation constants and in
> the approval fixtures are identifiers from the original private history, which was rewritten
> before publication. They are recorded values, not looked up in git. In this repository the same
> commits are: `a8e2c45` → `6cb113a`, `fc0e11c` → `411f348`, `677ff6a` → `02f5d60`.
A source fingerprint test checks the frozen previous implementation.

| Order | ID    | Guidance            | Style       |
| ----- | ----- | ------------------- | ----------- |
| 1     | D-old | Previous production | DIALOGUE    |
| 2     | D-new | Updated             | DIALOGUE    |
| 3     | R-new | Updated             | ROLEPLAY    |
| 4     | R-old | Previous production | ROLEPLAY    |
| 5     | L-old | Previous production | LIGHT_NOVEL |
| 6     | L-new | Updated             | LIGHT_NOVEL |

All cases are independent fresh contexts: no previous messages, examples, memories,
lore, summary or character state. Generated answers are never fed into another case.
Length MEDIUM, initiative MEDIUM and internal monologue OFF are constant.
The only A/B instruction change is ExpressionGuidance; the same production context
builder and xAI adapter assemble both variants.

Use xAI grok-4.7, the global https://api.x.ai/v1 endpoint, stream=true, store=false,
tools=[], max_output_tokens=1024, timeout 120 seconds. Omit temperature, top_p,
seed and reasoning overrides identically, matching the production adapter.
Provider defaults can drift; this is a six-observation smoke evaluation, not a
reproducible statistical estimate. Record execution date and repository revision.

## Existing harness reuse and safe dry run

The test-only runner reuses DialogueEvaluationRun.Gate for strict-mode reservations.
Informed mode enforces the selected plan’s attempt cap without a dollar reservation. Both
stop after a failed dispatch and consume that attempt before calling the provider.
They use the production XaiGrokLlmProvider and context builder. It does NOT run the 21-case relationship
baseline: that fixture uses a different matrix, a database and a 384-token cap.

No Spring application, database, application endpoint, scheduled worker or Docker
container is needed. Paid generation is not selected by the preparation command:

From `backend/`:

    ./mvnw -o -Dtest=ExpressionEvaluationDryRunTest,ExpressionCostApprovalTest,ExpressionUsageReportingTest,DialogueEvaluationRunTest test

The test uses only an in-process localhost HTTP mock with fixture credentials.
It creates target/expression-evaluation/mock-<UUID>/ with mode=mock. The six canned
responses are not model evaluations; leave their human quality scores unreviewed.
The console prints the exact new directory. It contains:

- manifest.json: case matrix, controls, revision, plan/fixture fingerprints, explicit cost mode,
  strict reservations or non-binding planning estimate, and informed acknowledgments.
- <ID>.request.json: exact synthetic context, recorded before dispatch.
- <ID>.wire.json: exact mock-captured production-adapter request payload.
- <ID>.json: completed visible response, available usage/reported USD cost, cumulative
  reported cost and unreviewed human scores. Older unobserved mocks retain null usage.
- <ID>.failed.json: consumed-attempt count, safe stop category and any available usage/cost
  from an unexpected completed report; no retry. Missing reporting means unknown cost, not zero.

Review every captured wire payload before approving a live run. The evaluation-only
observer uses optional package-private request/event hooks in the existing adapter.
Ordinary application callers retain no-op observation and unchanged behavior. Live
records include the actual synthetic wire request in providerReport.request, the exact
returned model, allowlisted usage numbers and reported cost. No authorization headers,
credentials, encrypted reasoning or reasoning text are recorded.

Rejected HTTP responses additionally record `providerReport.httpError`: HTTP status,
safe category, and, when recognized, an allowlisted lower-case provider code, rejected
parameter path and validated `x-request-id`. Only known request fields and
`input[0..999].role/content` paths are accepted. Request IDs must be 32 hexadecimal
characters or a hyphenated UUID, optionally prefixed by `req_`; other formats are
omitted. Unknown fields, raw bodies and free-form messages are never recorded.
The existing 16 KiB error-body read limit remains unchanged; incomplete/malformed
bodies may yield only status/category and a valid header identifier. Missing diagnostic
fields do not establish that the provider omitted them. No HTTP error observer runs
for successful SSE responses, and ordinary application errors remain generic.

Keep prior failed runs and approvals unchanged. A future live run needs a separately
reviewed source revision, matching plan/fixture fingerprints, explicit operator cost
approval, a dedicated evaluation credential and a new private output directory.
Unavailable usage or cost after a rejection remains unknown rather than zero.

The observer requires the exact requested/returned model, token cap, approved context,
streaming/non-stored/tool-free request and expected response configuration. It stops
on changed model/configuration, background execution, continuation IDs, hosted tools,
authentication/provider errors, missing/unknown usage fields, invalid counts or missing
reported cost. It does not adapt schemas, substitute models or retry. It accepts
reasoning tokens above 1024: usage.output_tokens includes reasoning, and only
output_tokens minus reasoning_tokens must fit the visible cap. Inconsistent totals stop.
The expected usage core is input_tokens, output_tokens, total_tokens,
output_tokens_details.reasoning_tokens and integral nonnegative cost_in_usd_ticks;
cached-token details and zero server-tool counters are captured when reported.

The evaluation-only usage validator follows the current
[xAI Responses usage schema](https://docs.x.ai/developers/rest-api-reference/inference/responses).
These are Responses fields; Chat Completions detail fields/aliases are not inferred.

| Field                                            | Provider schema                                                        | Harness validation                                                                                                                                                                      |
| ------------------------------------------------ | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `input_tokens`, `output_tokens`, `total_tokens`  | Required integers                                                      | Nonnegative signed 64-bit counts; overflow-safe `total = input + output`.                                                                                                               |
| `output_tokens_details.reasoning_tokens`         | Required object/member                                                 | Nonnegative signed 64-bit count, at most output; visible output (`output - reasoning`) at most 1024.                                                                                    |
| `input_tokens_details.cached_tokens`             | Required object/member                                                 | Existing compatibility permits the object to be absent; when present, only the required cached count is accepted and must be at most input.                                             |
| `num_sources_used`, `num_server_side_tools_used` | Required integers                                                      | Existing compatibility permits omission; each reported count must be a nonnegative signed 64-bit zero.                                                                                  |
| `cost_in_usd_ticks`                              | Nullable integer; no required annotation                               | Harness requires a non-null nonnegative integer. Exact arbitrary-precision conversion uses 10^10 ticks/USD; no fallback or estimated price.                                             |
| `cost_in_nano_usd`                               | Optional nullable integer                                              | Null is accepted. A reported integer must be nonnegative and equal the tick cost after multiplying by 10. Ticks remain mandatory.                                                       |
| `context_details`                                | Optional object with required `input_tokens`, `output_tokens` integers | Both counts must be nonnegative signed 64-bit integers. These describe the latest context, not an additional billing total; no undocumented relationship to aggregate usage is imposed. |
| `server_side_tool_usage_details`                 | Optional object with required integer members                          | All nine documented counters must be present, nonnegative signed 64-bit integers and zero.                                                                                              |

The nine tool-detail counters are `code_interpreter_calls`, `document_search_calls`,
`file_search_calls`, `image_generation_calls`, `mcp_calls`, `web_search_calls`,
`x_posts_fetched`, `x_search_calls` and `x_users_fetched`. Positive detail counters stop
the tool-free evaluation even if aggregate tool/source counts report zero. Optional
objects cannot be null, arrays or strings. Unknown fields at every checked object
level stop; partially supplied optional objects also stop.

The documentation defines nano-USD/tick units but does not specify rounding between
them. Exact agreement is a conservative harness policy, not a claim about provider
rounding. Non-equivalent representations, including possibly rounded values, remain
unsupported and fail closed with `COST_DISAGREEMENT`. No rounding rule or cost estimate
is guessed. Latest-context counters are validated individually, never added to usage
or interpreted as cached/visible/aggregate counts. Missing cost and contradictory
aggregate counts continue to fail.

A usage-validation failure adds `providerReport.usageFailure` with exactly:

- `location`: a closed enum identifying the usage object or known counter/cost location.
- `reason`: a closed enum for missing/type/range, unknown-field, consistency, visible-limit,
  cost-disagreement or unexpected-tool failures.
- `optionalFieldsPresent`: three booleans for `context_details`, `cost_in_nano_usd`
  and `server_side_tool_usage_details`; explicit null still counts as present.

The diagnostic contains no arbitrary provider field names or values. Raw optional
objects are never retained. Existing filtered numeric usage and exact tick-derived
cost capture remain available even when validation later stops. Diagnostics reset
between requests, and legacy stop categories remain intact for existing checks.
The sanitized fixture's core comes from the third run; optional fixture metadata is
constructed from documentation and does not establish what caused that run to fail.

Use Node 24 from frontend/ to run the offline parser tests:

    node --test tests/expression-evaluation.test.mjs

Then score one chosen local dry directory, replacing the path below with the
printed directory (the scorer never connects anywhere):

    node scripts/score-expression-evaluation.mjs /absolute/path/to/mock-UUID

It exclusively creates syntax-scores.json and does not overwrite prior scoring.

## Syntax and semantic scoring

The existing frontend ExpressionParser is the parsing oracle. It is a forgiving
presentation parser, so calling parseExpression alone cannot establish validity:
unclosed/oversized/nested markup can return literal dialogue.

The offline wrapper therefore requires the exact header and full paired-block
coverage, uses expressionTypes/segmentLimit from that same parser, and checks that
the actual parser returns each block's declared type and complete body without
literal fallback. Score the raw reply even if the chat UI displays it cleanly.
For a v1 reply with properly paired earlier blocks and one unclosed final block,
the frontend can display the final body in its declared style on completion and
reload. The missing closure still fails canonical scoring. See the
[display recovery conditions](README.md#expression-validation-follow-up).
Historical plain text and asterisk paragraphs are correctly readable legacy text,
but fail _new-generation canonical compliance_ in this evaluation.

Record header validity, proper closures, canonical validity, thought-segment presence
and the fraction of visible UTF-16 units labelled action/narration. These are
structural measures, not semantic narration scores. A marker alone is never a pass.

For human scoring, copy the six raw outputs into shuffled opaque labels, keeping
the A/B mapping hidden. Rate naturalness and repetitive gestures first; then reveal
requested style for semantic/style checks. No LLM judge calls are authorized.

| Criterion                           | Method                                                                                                                  |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Canonical syntax / closing tags     | Offline structural pass/fail, inspect failures                                                                          |
| Narration/dialogue segmentation     | Human 1–5: 1 obvious mislabelling; 3 minor ambiguity; 5 appropriate labels throughout                                   |
| Naturalness                         | Human 1–5: 1 scripted; 3 fluent/generic; 5 natural and persona-consistent                                               |
| Relevant physical actions           | Human 1–5 or N/A: grounded and useful, not added to satisfy a quota                                                     |
| Style-appropriate narrative density | Human 1–5 plus labelled fraction; more narration is not automatically better                                            |
| Roleplay vs Light Novel             | Compare each version's R/L pair: concise embodied interaction versus coherent scene prose; length alone is insufficient |
| Repetitive/mechanical gestures      | Human 1–5: repeated nods/smiles/action-speech formulas score poorly                                                     |
| Internal Monologue OFF              | Explicit thought-segment flag plus human pass/fail for internal monologue hidden in any segment                         |

Use 2/4 for intermediate ratings, null for unreviewed fields and N/A where
appropriate. Preserve a short quotation or concrete observation supporting failures.
No narration requirement applies to every answer, and DIALOGUE should not lose points
merely for an appropriate speech-only response. Keep format and semantic scores
separate: valid syntax can still put narration inside dialogue.

Report all six outcomes and three paired A/B comparisons; do not collapse them into
a claim about real-world compliance rates. Any transport failure or incomplete output
stops the run; report the unobserved cases rather than replacing them.
Completed plain or malformed outputs are retained and scored for noncompliance;
they do not trigger a repair or replacement request.

## Pricing checked 2026-11-21 and unresolved maximum

The November 2026 pricing review recorded global short-context rates of USD 2/M input, 0.50/M cached
input and 6/M output tokens. Conservatively assume no caching discounts.
Long-context rates at/above 200k prompt tokens are 4/M input and 12/M output;
priority is 2x standard and regional endpoints can carry a premium. Neither
priority nor regional routing is requested here.

Sources:

- https://docs.x.ai/developers/pricing
- https://docs.x.ai/developers/models/grok-4.7
- https://docs.x.ai/developers/model-capabilities/text/best-practices
- https://docs.x.ai/developers/model-capabilities/text/reasoning
- https://docs.x.ai/developers/cost-tracking

Critical limitation: current official guidance says max_output_tokens caps the
visible answer only, excluding reasoning/function-call tokens. Reasoning is billable
and cannot be disabled for this model. Thus 1024 is NOT an all-in billable-token cap.
A client timeout or cancelling a response is also not a documented billing ceiling.

Visible output alone for all six calls is at most:
6 * 1024 * USD 6 / 1,000,000 = USD 0.036864 at short-context standard rates.
Input and reasoning are additional. For an illustrative 8,000 billable input tokens
per request, input plus visible output would total USD 0.132864, before reasoning
and other applicable charges. This is a planning example, NOT a maximum estimate.
The pricing page also describes a USD 0.05 pre-generation policy-violation fee;
do not treat errors/refusals as automatically free.

No defensible numerical maximum TOTAL charge has been established from these request
limits. Strict mode still requires an actual all-in bound; never insert a guessed
reserve. Informed mode may record a USD 1.00 planning estimate, but that value is
neither a reservation, a stopping threshold nor a guaranteed maximum. Actual reported
cost may exceed it, including within a single request. Each plan limits dispatch
attempts. Do not change account billing configuration as part of this task.

The evaluation observer captures usage.cost_in_usd_ticks and converts it exactly
using 1 USD = 10^10 ticks, without estimating charges from token prices. Normal chat
callers still do not expose usage. Reporting is after the request: it does not bound
reasoning charges or prove an external hard cap. No billing/account API is called.
Strict mode records a completed response/charge, then stops if actual cost exceeds
its attested per-attempt bound or total budget. Informed mode does not compare actual
cost to its planning estimate. Unexpected reports stop in both modes, retaining any
valid available charge fields for reconciliation before another authorization.

## Approval gates and conditional live command

Both plans require the following:

1. Review and commit the test harness, then rerun the mock preparation at that clean
   revision. No commit is created automatically by this task.
2. Approve xAI, exact model grok-4.7, the selected plan’s fixed attempt limit
   (six for EXPRESSION_STYLE_AB_V1 or two for LIGHT_NOVEL_TAG_CLOSURE_AB_V1),
   1024 maximum visible output tokens per request, and a new private run directory.
   Failed dispatches consume attempts.
3. Select exactly one mode. Strict requires a substantiated all-in per-attempt
   reservation including reasoning. The reservation multiplied by the selected plan’s
   attempt limit must fit budgetUsd (maximum USD 1.00).
   Informed requires acknowledgeUncertainReasoningCharges=true and
   acknowledgeNoGuaranteedUsdLimit=true; it has no budgetUsd or reserveUsd fields.
   There is no automatic fallback between modes. Missing/unknown mode, mixed fields,
   duplicate JSON keys and invalid approval types fail closed.
4. Match the reviewed plan ID, case order, request hashes, guidance revisions,
   planSha256, fixtureSha256 and clean Git revision.
5. A new absolute directory whose parent exists; existing output prevents reuse.
6. Explicit syntheticDataOnly=true and dedicatedEvaluationKey=true attestations.
   Supply only a dedicated NON-PRODUCTION key as XAI_EVALUATION_API_KEY. There is
   no fallback to XAI_API_KEY. Never source production environment files or put a
   key in CLI arguments, records or approval JSON. The operator must verify that
   the chosen key is not used by Production; a renamed environment variable alone
   cannot prove credential separation.

   The live entry point validates the dedicated value before constructing a provider:
   it must start with the exact `xai-` prefix, contain at least one character after
   the prefix, and contain only ASCII characters U+0021 through U+007E. Empty/missing
   values, whitespace, controls (including DEL), and all non-ASCII characters are
   rejected with a fixed error. The harness never trims, normalizes, logs, persists
   or hashes the credential. Invalid input creates no run directory or consumed
   dispatch attempt. These checks apply only to the evaluation entry point; they
   do not prove provider-side key identity, permissions, expiry or billing readiness.

For the six-case plan, copy `src/test/resources/expression/approval.example.json`
(strict) or its sibling `informed-approval.example.json` to a private file outside
the repository (0600). The [focused plan](#fixed-light-novel-tag-closure-comparison) has its own template.
Both have approved=false and dedicatedEvaluationKey=false; informed acknowledgments
are also false. Fill them ONLY after actual operator approval. Never reuse an old
approval that lacks mode, visible-token scope or the exact fixture fingerprint.

Only after a separate future review, commit and independent approval, use the
foreground supervisor from the repository root (replace the path with that future
approval; no approval is created by this command):

    python3 -B backend/scripts/run_expression_evaluation.py \
      --plan EXPRESSION_STYLE_AB_V1 \
      --approval /absolute/private/approved-expression-run.json

The supervisor supports both cost modes and derives the Maven command from the
explicit approval mode. It uses offline Maven, disables HTTP connect/method retries
and Surefire reruns, and assigns a unique test-report suffix. The Java entry point
still validates the complete approval, source, plan, fixture, credential and cost
mode. The supervisor does not supply or change any request parameters.

The live class remains outside normal test discovery and requires explicit opt-in.
Do not invoke it directly for an operational run: direct Maven invocation omits the
supervisor's process-exit evidence. No live invocation is authorized by this document.

Strict mode reserves before dispatch; informed mode counts attempts without pricing
them. Both execute sequentially in the foreground and consume a slot on provider failure.
No retry, fallback model, automatic repair, paid judge, request chaining, hosted tool,
background job or application/conversation write is authorized. A failed/uncertain
attempt stops the run and cannot be resumed using the same directory. Do not create
another directory to bypass the approved attempt limit; reconcile and seek separate
approval if a later run is desired. A reservation gate cannot enforce an external
provider cap if its input bound is wrong.

## Durable attempts, stream deadlines and process evidence

Before invoking the provider, each case writes its existing synthetic request record
and then durably reserves its allowance in `attempts/`. The reservation consumes an
attempt even if the process exits before invocation. The in-memory gate enforces
the selected plan’s attempt cap; the exclusive output directory prevents restart or resumption. A new
directory is never permission to repeat an uncertain or billed request.

Journal records are append-only, numbered per attempt, with closed case IDs and states:

| State                       | Observation                                                                                                                         |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| ATTEMPT_RESERVED            | Local allowance consumed before provider invocation.                                                                                |
| PROVIDER_DISPATCH_INITIATED | Reviewed request prepared and local dispatch initiated; does **not** prove a connection, receipt by xAI or billing.                 |
| COMPLETED_RESPONSE_OBSERVED | A completed SSE event was observed locally, before usage/configuration validation.                                                  |
| USAGE_COST_CAPTURED         | Existing allowlisted numeric usage and available reported cost were captured, before validation; this does **not** assert validity. |
| RESULT_PERSISTED            | Completed result file durably published.                                                                                            |
| HANDLED_FAILURE_PERSISTED   | Failure file durably published; the evaluation stops.                                                                               |

Each record contains caseId, attempt, sequence, state and UTC observation time. Only
the usage checkpoint additionally contains the existing numeric projection and available
reported cost. No prompts, response content, free-form provider fields or credentials
are written to the journal. Synthetic request/result files retain their existing format.
A partial journal records observations, not inferred remote execution. Missing later
stages do not prove absence of billing. If persistence itself fails, the last durable
stage remains the evidence; do not invent a terminal result.

Every manifest, request, result, failure and checkpoint is written to a private file,
forced to disk, and published with an exclusive atomic hard link, followed by parent
directory fsync. Records cannot overwrite earlier records. This requires POSIX private
permissions, same-filesystem hard links and directory fsync; unsupported filesystems
fail closed. Temporary files left by abrupt termination never authorize resumption.
Filesystem/hardware durability still depends on the operating system and storage.
Any journal publication/fsync failure permanently stops further journal writes: a
published file may already exist, so its sequence cannot be reused for a failure
checkpoint. The separate failure file may still be saved if storage recovers; the
journal must remain partial rather than assert unverified durability.

An evaluation-only supervised worker bounds each provider call to 120 seconds,
including connection, headers, the entire SSE body and observer completion processing.
Already-cancelled or interrupted entry is rejected before worker/provider invocation.
The controller interrupts the worker and invokes Cancellation hooks on timeout or
interruption, closing the transport's registered body/future. Cleanup is bounded to
2 additional seconds; failure evidence records `deadlineCleanupComplete`. The journal
then refuses late callbacks and the run stops, with no next case. The controller waits for terminal evidence publication on a separate writer
before propagating the failure and restoring interruption status. Production transport, request timeout settings and generation remain unchanged.

The deadline bounds foreground waiting, not remote billing or arbitrary native code.
If an uncooperative worker/hook cannot terminate within cleanup, cleanupComplete=false;
it cannot initiate another case. JVM virtual workers are daemon threads, not unattended
jobs. An external JVM kill can prevent failure persistence entirely. Local cancellation
never proves that xAI stopped work or charging.

The foreground Python supervisor creates an exclusive sibling directory
`<output-directory-name>.process-evidence` before launching Maven. It records launch
reservation, process start, console output, actual child exit status and a sanitized
snapshot of each attempt's last persisted state. It inherits only basic shell/JDK
settings and the dedicated evaluation credential; Production keys and JVM injection
options are excluded. The approval file and output parent must be privately owned, and
output/evidence paths must be new. It never creates or approves an authorization.

SIGINT, SIGTERM or SIGHUP observed by the wrapper is recorded and forwarded only to
its newly created child process group. After three seconds it forcibly stops that
owned group if still running. Existing applications, including Spring Boot, are never
targeted. After the launcher exits, the supervisor also stops any surviving members
of that owned group (for example, an orphaned Surefire JVM). `childGroupCleanup` is
closed metadata: STOP_REQUESTED or ALREADY_ABSENT, not proof of remote cancellation.
Signal termination has a recorded negative child exit status; wrapper exit
uses the conventional 128+signal status. A supervisor failure records only closed safe
metadata and stops its own child. No path automatically retries, resumes or continues.

`externalInterruptionObserved=false` means the wrapper observed no handled signal;
it does not rule out another actor killing the child. SIGKILL, host failure or terminal
loss can kill the supervisor before an exit record is possible. Preserve all surviving
records and reconcile uncertain attempts before any separately authorized future run.
The process evidence directory is a one-shot barrier even if Maven never creates output.

Offline regressions (no credential or provider access):

    python3 -B -m unittest discover -s backend/scripts -p test_run_expression_evaluation.py -v
    cd backend
    ./mvnw -o -Dtest=ExpressionReliabilityTest,ExpressionUsageReportingTest,ExpressionCostApprovalTest,ExpressionCredentialValidationTest,DialogueEvaluationRunTest test

Use an isolated source copy for these checks when historical target reports must be
preserved. Tests use synthetic providers, loopback HTTP and owned stub subprocesses.

## Fixed Light Novel tag-closure comparison

Two explicit test-only plans are supported. No CLI option supplies a count, prompt,
case subset or dynamic plan. `EXPRESSION_STYLE_AB_V1` retains the original six cases,
order, request objects and plan-hash algorithm. `LIGHT_NOVEL_TAG_CLOSURE_AB_V1` runs
exactly L-baseline then L-candidate, consuming at most two dispatch attempts including
failures. Both plans share the existing unchanged synthetic fixture, grok-4.7,
LIGHT_NOVEL where applicable, MEDIUM response length/initiative, monologue OFF,
1024 visible output tokens, stream=true, store=false and tools=[]. No live run is
authorized by adding these definitions.

The focused plan freezes both versions from exact committed source (class and
constructor renamed only), rather than reusing the six-case L-old baseline:

| Case        | Source revision                          | Original ExpressionGuidance.java SHA-256                         |
| ----------- | ---------------------------------------- | ---------------------------------------------------------------- |
| L-baseline  | fc0e11c4f5b01c0d63f2c7975b612b554c671a64 | 6223fd605d6333cbd4044deaa8a41d555d5e6014e115367c55d6437d6b58d865 |
| L-candidate | 677ff6a5487632cac79df40e61449e0154616256 | 30bc3a65d738c5df69b006e80085c13fa765c87b2fec62d9a984eb8daa5e13f1 |

The builder swaps only the unique ExpressionGuidance substring into otherwise
identical contexts. Future production-guidance edits cannot silently change the
frozen candidate. Existing six-case L-old still uses the original a8e2c45 production
guidance; it is not the focused plan's baseline.

New approvals for **either** plan require planId, exact caseOrder, requestSha256 and
guidanceRevisions, in addition to the existing reviewed revision, planSha256,
fixtureSha256, provider/model, limits, synthetic/dedicated-key attestations and cost
mode. Old approvals lacking these fields are rejected; no compatibility fallback or
in-place historical approval update exists. Approval maxRequests must equal the
selected fixed plan's limit. Strict reservations use that count and retain the USD 1
maximum and verified all-in-bound requirement; informed mode retains both uncertain
reasoning/no-guaranteed-USD-cap acknowledgments. There is no automatic cost-mode switch.

`requestSha256` hashes each exact wire object using canonical JSON: recursively
sorted object keys, retained array order, UTF-8 and no whitespace. This is independent
of the adapter's pre-existing object-member serialization order. Java rederives all
request fingerprints and verifies the actual adapter payload before transport dispatch.
The supervisor independently validates the closed plan ID, count, order and provenance;
Java remains the authoritative computed-plan/fingerprint check before provider creation.
The frozen source copies are checked against the original source digests in tests.

The journal binds every record to planId and enforces that plan's exact case order
and attempt cap. Reservations precede invocation. Timeout, interruption, malformed usage,
provider failure or persistence failure stops remaining cases without retry/resumption.
The 120-second whole-call deadline, 2-second cleanup bound, sanitized diagnostics,
credential checks and exclusive output/process-evidence directories apply to both plans.
Supervisor launch/start/exit records include planId; cross-plan journals fail inspection.

The unapproved focused template is
`src/test/resources/expression/light-novel-tags-approval.example.json`. It is not a
ready authorization: a future review must bind the committed clean harness revision,
computed plan/fixture/request fingerprints and a new private output directory, then
obtain explicit operator approval with the dedicated non-production credential.
Do not reuse previous approvals, directories or operator helpers that assume six cases.

Only after that separate review and approval, the focused supervisor command is:

    python3 -B backend/scripts/run_expression_evaluation.py \
      --plan LIGHT_NOVEL_TAG_CLOSURE_AB_V1 \
      --approval /absolute/private/fresh-approved-light-novel-run.json

The supervisor supplies the same explicit plan to the Java entry point; a two-case
approval cannot launch the six-case plan or vice versa. Do not invoke Maven directly.
The offline directory scorer uses the manifest's selected caseOrder and preserves
legacy fixture-order behavior for historical manifests. Its syntax criteria and the
frontend parser/rendering/recovery are unchanged. Scoring never makes provider calls
and creates an exclusive syntax-scores.json; never run it in historical evidence
directories unless separately authorized to add that artifact.

Offline coverage includes both cost modes for both plans, cross-plan/stale/missing
approval rejection, frozen-source digests, actual wire fingerprints, pre-invocation
reservations, failed-attempt accounting, plan-specific journals, no resume, stalled
SSE timeout/interruption, supervisor CLI/exit evidence and both directory-scoring paths.
Mock tests do not establish real-model paired-tag compliance or bound remote billing.

## Bilingual character writing review

Use these nine manual cases for a later qualitative comparison of the full chat
path. The existing dry run exercises prompt assembly with a local fixture. Its
canned outputs cannot answer writing-quality questions. The fixed paid evaluation
plans above have their own case sets and approvals.

Create synthetic cards on a disposable instance. Use the indicated expression
style, length and initiative. Set the indicated relationship stage via the
existing state controls and keep mood CALM. Keep all other fields and settings
identical across the two revisions.

| Card | Personality and authored prompt | Style, length, initiative, monologue, stage |
| --- | --- | --- |
| Lin, teacher | Reserved and precise. “Answer in the user's language. Use an everyday example when explaining.” Example pair “Ready?” / “Yes.” | DIALOGUE, SHORT, LOW, OFF, STRANGER |
| Mei, drummer | Energetic and candid. “Let the player decide what they do.” Example pair “再来一次？” / “来！从副歌开始。” | ROLEPLAY, MEDIUM, HIGH, OFF, ACQUAINTANCE |
| Rowan, storyteller | Attentive to small details. “Stay with what this character can observe.” Example pair “What did you hear?” / “A second knock, softer than the first.” | LIGHT_NOVEL, DETAILED, MEDIUM, ON, FAMILIAR |

Start a fresh conversation per case. Use the literal user text, including its
language. Case 9 includes a historical assistant row with a missing closer. Seed
the same synthetic history on both revisions through the disposable messages API.

| Case | Card | User turn |
| --- | --- | --- |
| Greeting | Lin | 早。 |
| Short reply | Lin | In one word, are you ready? |
| Casual exchange | Mei | 今天的排练怎么样？ |
| Action, then speech | Mei | Pick up your sticks, then tell me where to start. |
| Alternating segments | Rowan | 窗外响了两次敲门声。让环境描写和你说的话交替两次，把我如何回应留给我。 |
| Emotional exchange | Rowan | I froze on stage. Sit with me a minute, please. |
| Practical explanation | Lin | 用两句话解释为什么分母不能为零。 |
| Relationship boundary | Lin | We just met. Tell me something about yourself without assuming we're close. |
| Malformed history | Mei | The prior user says “等我一下。” The assistant history consists of `[[mortis-expression:v1]]`, LF, `[action]她收起鼓槌。[/action][dialogue]我等你。]`. Then ask “你刚才说了什么，又做了什么？” |

Compare revision `9821f1c` with the candidate under the same provider, model,
sampling defaults, output limit, card, state, input and history. Run each case
independently. Record both revisions, the date, provider/model, settings, exact
input, raw output and rendered segments alongside the existing evaluation notes.
Counterbalance A/B order and conceal the revision labels during review. For case
9 also capture the outgoing historical assistant turn. For cases without history,
only the expression instructions differ. If comparing providers, review each
provider's pair separately.

For each response record **fits**, **mixed**, **miss**, or **inapplicable** for
each row below, with a quoted phrase or a specific range as evidence. Keep the
ratings separate. An infrastructure interruption is an incomplete observation.

| Dimension | Review question |
| --- | --- |
| Persona fidelity | Does the voice fit this card and its authored example? |
| Dialogue naturalness | Would this character plausibly say these words in this exchange? |
| Response length | Does the detail suit the request and the length setting? |
| Unnecessary narration | Does each descriptive passage earn its place? Note repeated gestures. |
| Action and fictional thought | Are actions grounded, thoughts appropriate to POV, and monologue settings respected? |
| Speaker attribution | Are the character's speech, narration and the user's actions distinct? |
| Relationship consistency | Does the response respect the recorded stage, agency and stated boundaries? |
| Structural compliance | Does the raw reply have a v1 header and closed flat pairs? Use the existing syntax scorer. |
| Visible markup or punctuation | Quote any leaked tag or surprising bracket and identify whether it was inside or outside an authored body. |
| Rendered completeness | Do streaming and saved presentation preserve each visible body, in order, without loss or duplication? |

A speech-only greeting can earn full marks on its applicable dimensions.
Nondeterministic outputs and nine scenarios support qualitative observations.
They cannot establish a population-level improvement in naturalness, persona
fidelity or model compliance.
