# Expression Guidance A/B preparation v1

**Preparation only. No paid requests have been executed.** The live entry point
is outside ordinary test discovery and also requires an explicit approval document.
The example approval is deliberately invalid. Execution is currently **No-Go**:
a verified all-in cost reservation covering reasoning is still missing.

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

The new test-only runner reuses DialogueEvaluationRun.Gate for one-shot arming,
attempt counting and cumulative worst-case budget reservations. It uses the production
XaiGrokLlmProvider and context builder. It does NOT run the 21-case relationship
baseline: that fixture uses a different matrix, a database and a 384-token cap.

No Spring application, database, application endpoint, scheduled worker or Docker
container is needed. Paid generation is not selected by the preparation command:

From backend/:

    ./mvnw -o -Dtest=ExpressionEvaluationDryRunTest,DialogueEvaluationRunTest test

The test uses only an in-process localhost HTTP mock with fixture credentials.
It creates target/expression-evaluation/mock-<UUID>/ with mode=mock. The six canned
responses are not model evaluations; leave their human quality scores unreviewed.
The console prints the exact new directory. It contains:

- manifest.json: case matrix, controls, repository revision, plan fingerprint, reservations.
- <ID>.request.json: exact synthetic context, recorded before dispatch.
- <ID>.wire.json: exact mock-captured production-adapter request payload.
- <ID>.json: completed visible response; usage and human scores initially null.
- <ID>.failed.json: conservative consumed-attempt record on failure; no retry.

Review every captured wire payload before approving a live run. The live adapter
does not expose wire/usage callbacks, so live request records contain the same
fingerprinted contexts; no claim is made that live usage was measured.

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
limits. A proposed USD 1.00 authorization is a desired cap, not proof the provider
will honor it. Do not insert a guessed reserve into the approval. First obtain a
documented upper bound including billable reasoning and any applicable fees, or
separately review a suitable provider-enforced isolated spending ceiling. Do not
change account billing configuration as part of this preparation. A soft/postpaid
limit can exclude prepaid spending and is not automatically an all-in cap.

The existing production adapter discards usage metadata, so usage stays null unless
independently attributable provider usage is supplied later. xAI documents
usage.cost_in_usd_ticks (1 USD = 10^10 ticks); measured usage is not a reservation.
Do not fetch billing/account data automatically.

## Approval gates and conditional live command

Execution requires ALL of the following:

1. Review and commit the test harness, then rerun the mock preparation at that clean
   revision. No commit is created automatically by this task.
2. Explicit operator approval of xAI, exact grok-4.7, at most SIX billable calls,
   maximum USD budget (proposed 1.00), and one new private run-directory identity.
3. A substantiated all-in per-attempt reservation, including reasoning; six such
   reservations must fit the approved total. Current preparation has NOT supplied
   that evidence. Do not mark it verified merely to unblock execution.
4. A reviewed planSha256 from the dry manifest and matching clean Git revision.
5. A new absolute directory whose parent exists; existing output prevents reuse.
6. Only the selected XAI_API_KEY supplied through the environment; do not source
   production environment files or put the key in CLI arguments or approval JSON.

Copy approval.example.json to a private local file outside the repository, mode 0600.
Fill in approved fields ONLY following actual approval and cost-bound review.
The sample's approved=false, missing reserve and unverified bound intentionally fail.

Only after those gates, run from backend/:

    ./mvnw -o -Dtest=ApprovedExpressionEvaluation test \
      -Dexpression.live=approved \
      -Dexpression.approval=/absolute/private/approved-expression-run.json \
      -Djdk.httpclient.disableRetryConnect=true \
      -Djdk.httpclient.enableAllMethodRetry=false \
      -Dsurefire.rerunFailingTestsCount=0

This command has NOT been run. It is currently blocked by missing authorization and
an unsubstantiated total-cost bound. The class is outside normal test discovery
and requires explicit opt-in even when selected by name.

The runner reserves before each dispatch and consumes a slot on provider failure.
No retry, fallback model, automatic repair, paid judge, request chaining, hosted tool,
background job or application/conversation write is authorized. A failed/uncertain
attempt stops the run and cannot be resumed using the same directory. Do not create
another directory to bypass the six-call authorization; reconcile and seek separate
approval if a later run is desired. A reservation gate cannot enforce an external
provider cap if its input bound is wrong.

