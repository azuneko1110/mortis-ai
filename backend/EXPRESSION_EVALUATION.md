# Expression Guidance A/B preparation v1

**Preparation only. No paid requests have been executed.** The live entry point
is outside ordinary test discovery and also requires an explicit approval document.
Both example approvals are deliberately disabled. Choose one mode explicitly:
`strict-budget` requires a verified all-in reservation; `informed-cost` instead
requires acknowledgment that reasoning-inclusive charges have no guaranteed USD cap.
Neither this preparation nor a planning estimate authorizes paid execution.

## Exact six cases

[Fixture](src/test/resources/expression/evaluation-v1.json) is the authoritative
synthetic input. Previous guidance is frozen from production
a8e2c45efbe625aab63a58871e7ba15f8ee51e64; updated guidance is the current
ExpressionGuidance, introduced at eb428d5c594b936cd7b9fc1b9f6c5ed3e1afc241.
A source fingerprint test checks the frozen previous implementation.

| Order | ID | Guidance | Style |
| --- | --- | --- | --- |
| 1 | D-old | Previous production | DIALOGUE |
| 2 | D-new | Updated | DIALOGUE |
| 3 | R-new | Updated | ROLEPLAY |
| 4 | R-old | Previous production | ROLEPLAY |
| 5 | L-old | Previous production | LIGHT_NOVEL |
| 6 | L-new | Updated | LIGHT_NOVEL |

Character name: 澄.
Description: 26岁的虚构成年人，喜欢弹吉他。不是任何已有作品中的角色。
Personality: 安静、独立、留意周围环境，说话自然简短。
Authored instruction: 使用简体中文。只依据已知场景回应，不替用户决定动作。

Every case uses this exact user message:

> 练习室的窗外还在下雨，桌上放着谱子，吉他靠在椅子旁。今天的练习结束了，我还坐在桌边。你接下来打算做什么？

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
Informed mode has a separate six-attempt gate with no dollar reservation. Both
stop after a failed dispatch and consume that attempt before calling the provider.
They use the production XaiGrokLlmProvider and context builder. It does NOT run the 21-case relationship
baseline: that fixture uses a different matrix, a database and a 384-token cap.

No Spring application, database, application endpoint, scheduled worker or Docker
container is needed. Paid generation is not selected by the preparation command:

From backend/:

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

| Field | Provider schema | Harness validation |
| --- | --- | --- |
| `input_tokens`, `output_tokens`, `total_tokens` | Required integers | Nonnegative signed 64-bit counts; overflow-safe `total = input + output`. |
| `output_tokens_details.reasoning_tokens` | Required object/member | Nonnegative signed 64-bit count, at most output; visible output (`output - reasoning`) at most 1024. |
| `input_tokens_details.cached_tokens` | Required object/member | Existing compatibility permits the object to be absent; when present, only the required cached count is accepted and must be at most input. |
| `num_sources_used`, `num_server_side_tools_used` | Required integers | Existing compatibility permits omission; each reported count must be a nonnegative signed 64-bit zero. |
| `cost_in_usd_ticks` | Nullable integer; no required annotation | Harness requires a non-null nonnegative integer. Exact arbitrary-precision conversion uses 10^10 ticks/USD; no fallback or estimated price. |
| `cost_in_nano_usd` | Optional nullable integer | Null is accepted. A reported integer must be nonnegative and equal the tick cost after multiplying by 10. Ticks remain mandatory. |
| `context_details` | Optional object with required `input_tokens`, `output_tokens` integers | Both counts must be nonnegative signed 64-bit integers. These describe the latest context, not an additional billing total; no undocumented relationship to aggregate usage is imposed. |
| `server_side_tool_usage_details` | Optional object with required integer members | All nine documented counters must be present, nonnegative signed 64-bit integers and zero. |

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
literal fallback. It adds no production grammar, repair, or renderer behavior.
Historical plain text and asterisk paragraphs are correctly readable legacy text,
but fail *new-generation canonical compliance* in this evaluation.

Record header validity, proper closures, canonical validity, thought-segment presence
and the fraction of visible UTF-16 units labelled action/narration. These are
structural measures, not semantic narration scores. A marker alone is never a pass.

For human scoring, copy the six raw outputs into shuffled opaque labels, keeping
the A/B mapping hidden. Rate naturalness and repetitive gestures first; then reveal
requested style for semantic/style checks. No LLM judge calls are authorized.

| Criterion | Method |
| --- | --- |
| Canonical syntax / closing tags | Offline structural pass/fail, inspect failures |
| Narration/dialogue segmentation | Human 1–5: 1 obvious mislabelling; 3 minor ambiguity; 5 appropriate labels throughout |
| Naturalness | Human 1–5: 1 scripted; 3 fluent/generic; 5 natural and persona-consistent |
| Relevant physical actions | Human 1–5 or N/A: grounded and useful, not added to satisfy a quota |
| Style-appropriate narrative density | Human 1–5 plus labelled fraction; more narration is not automatically better |
| Roleplay vs Light Novel | Compare each version's R/L pair: concise embodied interaction versus coherent scene prose; length alone is insufficient |
| Repetitive/mechanical gestures | Human 1–5: repeated nods/smiles/action-speech formulas score poorly |
| Internal Monologue OFF | Explicit thought-segment flag plus human pass/fail for internal monologue hidden in any segment |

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

Official global short-context rates for grok-4.7 are USD 2/M input, 0.50/M cached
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
cost may exceed it, including within a single request. The attempt cap is six, not
a dollar cap. Do not change account billing configuration as part of this task.

The evaluation observer captures usage.cost_in_usd_ticks and converts it exactly
using 1 USD = 10^10 ticks, without estimating charges from token prices. Normal chat
callers still do not expose usage. Reporting is after the request: it does not bound
reasoning charges or prove an external hard cap. No billing/account API is called.
Strict mode records a completed response/charge, then stops if actual cost exceeds
its attested per-attempt bound or total budget. Informed mode does not compare actual
cost to its planning estimate. Unexpected reports stop in both modes, retaining any
valid available charge fields for reconciliation before another authorization.

## Approval gates and conditional live command

Execution requires ALL of the following:

1. Review and commit the test harness, then rerun the mock preparation at that clean
   revision. No commit is created automatically by this task.
2. Explicit operator approval of xAI, exact grok-4.7, at most SIX dispatch attempts
   including failures, 1024 maximum VISIBLE output tokens, and a new private run directory.
3. Select exactly one mode. Strict requires a substantiated all-in per-attempt
   reservation including reasoning, six of which fit budgetUsd (maximum USD 1.00).
   Informed requires acknowledgeUncertainReasoningCharges=true and
   acknowledgeNoGuaranteedUsdLimit=true; it has no budgetUsd or reserveUsd fields.
   There is no automatic fallback between modes. Missing/unknown mode, mixed fields,
   duplicate JSON keys and invalid approval types fail closed.
4. Reviewed planSha256 AND fixtureSha256 from the dry manifest, and matching clean Git revision.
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

For strict mode copy src/test/resources/expression/approval.example.json to a private
file outside the repository (0600). For informed mode use informed-approval.example.json.
Both have approved=false and dedicatedEvaluationKey=false; informed acknowledgments
are also false. Fill them ONLY after actual operator approval. Never reuse an old
approval that lacks mode, visible-token scope or the exact fixture fingerprint.

Only after those gates, run informed mode from backend/:

    ./mvnw -o -Dtest=ApprovedExpressionEvaluation test \
      -Dexpression.live=approved \
      -Dexpression.costMode=informed-cost \
      -Dexpression.approval=/absolute/private/approved-expression-run.json \
      -Djdk.httpclient.disableRetryConnect=true \
      -Djdk.httpclient.enableAllMethodRetry=false \
      -Dsurefire.rerunFailingTestsCount=0

For strict mode use the same command with -Dexpression.costMode=strict-budget and
a strict approval file. The command and JSON mode must match. This command has NOT
been run. Informed mode requires actual informed authorization; strict mode remains
blocked without a verified bound. The class is outside normal test discovery and
requires explicit opt-in even when selected by name.

Strict mode reserves before dispatch; informed mode counts attempts without pricing
them. Both execute sequentially in the foreground and consume a slot on provider failure.
No retry, fallback model, automatic repair, paid judge, request chaining, hosted tool,
background job or application/conversation write is authorized. A failed/uncertain
attempt stops the run and cannot be resumed using the same directory. Do not create
another directory to bypass the six-call authorization; reconcile and seek separate
approval if a later run is desired. A reservation gate cannot enforce an external
provider cap if its input bound is wrong.

