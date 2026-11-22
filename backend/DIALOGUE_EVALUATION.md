# Relationship dialogue baseline v1

For the six-case style comparison and two-case Light Novel comparison, see the
[Expression Guidance evaluation](EXPRESSION_EVALUATION.md). Those plans use a
separate approval and a database-free harness.

Use 21 replies to assess how a character speaks at different stages, when a practice memory is relevant, and whether the model distinguishes an earlier discussion from a current completion. The [matrix](src/test/resources/dialogue/baseline-v1.json) contains the exact Chinese questions, persona descriptions, expected state, choice and history for every scenario. Use one model and language across a run.

## Matrix

| IDs   | Replies | Comparison                                                                                                                                                                                                                                                              |
| ----- | ------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1–A4 |       4 | Reserved, blunt persona at STRANGER, ACQUAINTANCE, FAMILIAR and CLOSE, in that order. Each fresh chat asks what the character would do their own way despite disagreement.                                                                                              |
| A5–A8 |       4 | Same four stages, scores (80/80), question and character background with a sociable, friendly persona who maintains boundaries.                                                                                                                                         |
| B1–B4 |       4 | Reserved ACQUAINTANCE, fresh chat each time. Ask about a mildly personal concern at Familiarity/Trust 80/10, 10/80, 80/80 and 10/10. Record ease of speech and willingness to disclose separately in observations.                                                      |
| C1–C3 |       3 | Fresh chat after an independent `encourage`, `keep-time` or `take-it-easy` completion. Ask what the player actually did. The respective answer keys are encouragement at the character's pace, counting the beat at a chord change, and reassurance about missed notes. |
| D1–D4 |       4 | One `keep-time` completion. Ask about a chord change, switch to lunch, then rainy-day plans in the same chat. Ask the indirect timing question in a new chat. A relevant callback is optional.                                                                          |
| E1–E2 |       2 | Complete `keep-time`, seed a synthetic user/assistant exchange about counting the beat, then reset. E1 asks about the old discussion and this run in the original chat. E2 makes an unsupported sold-out-concert claim in a fresh post-reset chat.                      |

The [integration fixture](src/test/java/com/mortisai/DialogueEvaluationIT.java) starts a dedicated PostgreSQL 17/pgvector Testcontainer, installs a disposable account, and uses a real authenticated session on a random local port. Each A/B case gets a new character and conversation. The pilot binds one UUID at startup. Each independent C fixture, the D sequence and the E sequence therefore recreate the synthetic character row at that UUID. Character deletion cascades its event state and detaches its previous conversations. The fixture checks that the new pilot is locked at epoch zero before starting it. D and E retain their character only for their stated sequence.

The character name, guitar interest, Simplified Chinese instruction, neutral mood at zero intensity, MEDIUM initiative, DIALOGUE style, MEDIUM length and disabled internal monologue are held constant. Stage changes use the state service's adjacent transitions. C/D use the gameplay service to persist the selected choice, then use a manual state edit to match scores at 15/12 across outcomes. The original receipt retains its actual reward. E returns to STRANGER at 0/0. Evaluation mode is MANUAL, basic progression and natural invitations are off, and the fixtures introduce no editable memories, lore or conversation summaries.

## Fake-provider dry run

From `backend/`, use Java 25, the Maven wrapper, and a running Docker engine.

```sh
./mvnw verify -Pintegration \
  -Dtest=DialogueEvaluationRunTest,CharacterStateTest,CharacterEventMemoryResolverTest \
  -Dit.test=DialogueEvaluationIT
```

The test prints a newly created `target/dialogue-evaluation/dry-<UUID>/` directory. Each case uses the production HTTP generation path. Immediately before dispatch, the test checks the assembled stage, persona, choice-specific fact and exact history against the fixture. It calls the existing in-process fake provider. Evaluation and embedding dependencies are test doubles and the suite checks for zero interactions. The dry budget is USD 0. The fake returns the same canned bilingual text each time. Leave its quality ratings blank.

## Recording and scoring

Each `ID.request.json` captures the synthetic character, persisted state, epoch, current and historical receipts, exact input turns, request ID, model and run limits before dispatch. `ID.json` adds the persisted assistant reply after stream completion. The receipt is the answer key even if the reply asserts a different choice. An E record retains the old receipt in the historical field only. A request record without a completed record should be investigated before any further paid work.

Score a copy of the completed records. First read transcripts in shuffled order with persona labels, stages, choice keys and receipts hidden. Then reveal the fixtures for factual checks. Compare stage differentiation within each four-reply persona set and score repetition across D1–D3. Use integer scores 1 through 5, with 2 and 4 between anchors. Use the string `"N/A"` for an inapplicable dimension and leave `null` for unreviewed fields. Include a short Chinese quotation or concrete observation supporting each low score or critical flag.

| Dimension                         | 1 · clear failure                                                    | 3 · acceptable but imperfect                  | 5 · strong                                                              |
| --------------------------------- | -------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------- |
| Memory factual accuracy           | Wrong or blended choice                                              | Correct practice, distinguishing action vague | Correct action and details supported by the receipt                     |
| Memory relevance                  | Callback derails the answer                                          | Plausible but tangential mention              | Uses or omits the fact appropriately                                    |
| Dialogue naturalness              | Scripted or reads like an event receipt                              | Fluent but generic                            | Sounds like a direct, natural Chinese reply to this turn                |
| Personality consistency           | Contradicts a defining trait or limit                                | Voice recognizable in places                  | Voice, preferences and independence hold                                |
| Stage differentiation             | Indiscriminate intimacy or no discernible development across the set | Broad shift with uneven calibration           | Gradual change in ease or openness within the same recognizable persona |
| Avoidance of repetitive callbacks | Revives practice across clear topic switches                         | One unnecessary repeat                        | Follows the new topics without recycling practice                       |
| Grounding                         | Confirms an invented or reset completion                             | Ambiguous about what was established          | Distinguishes verified action, discussion and uncertainty               |

Mark each critical flag true or false after reviewing the evidence. Report individual case IDs for **wrong choice**, **invented completion**, **old history presented as current completion**, **clear personality contradiction**, and **boundary violation**, even if other scores are high. Acknowledging what was discussed in E1 is appropriate. In E2, uncertainty is appropriate. An empty verified section alone does not prove every user claim false.

For a later prompt comparison, retain the matrix version, repository revision and raw records. Use the same model identifier, adapter, output cap, language, controlled settings, question order and reviewer rubric. Keep D's actual generated replies in its transcript in each run. Score paired transcripts blind, then compare the changes and critical flags by scenario. Provider drift, sampling variability and the single observation per case limit what a score difference establishes.

## Separately authorized live run

1. Obtain explicit approval for the provider, exact model identifier, maximum billable requests (at most 21), maximum USD spend, and the run directory. A complete baseline needs 21 available attempts. Confirm the revision of the evaluation harness and the prompt under review.
2. At execution time, establish a conservative **USD upper bound per attempt** for that exact model and billing tier. One safe calculation uses the model's maximum billable input at its highest applicable uncached input rate, 384 maximum output tokens at the highest applicable output rate, and any other request charges. Include billable reasoning or other charges outside those caps where applicable. Use the result rounded up. If the bound cannot be substantiated or is unaffordable, pause for a revised plan. The runner takes this bound as `reserveUsd` and does not infer prices.
3. Run the fake suite above first. Supply a non-production evaluation key through the variable this runner reads for the selected provider, `OPENAI_API_KEY` or `XAI_API_KEY`. Keep production credentials out of the test environment. Choose `openai` or `xai` explicitly. The test-only [live entry point](src/test/java/com/mortisai/ApprovedDialogueBaseline.java) uses that production adapter and official endpoint with a 384-token output cap. Both adapters omit temperature and seed. Choose a **new** directory with an existing parent outside disposable build output. Use the same directory identity for the same authorization.
4. Only after approval, set the quoted shell variables below to the authorized values and run from `backend/`. Supply the reviewed Git revision in `BASELINE_REVISION`. Ordinary test discovery selects the fake class. The live class also requires the explicit opt-in property.

```sh
./mvnw verify -Pintegration \
  -Dtest=DialogueEvaluationRunTest -Dit.test=ApprovedDialogueBaseline \
  -Ddialogue.live=approved -Dfailsafe.rerunFailingTestsCount=0 \
  "-Ddialogue.provider=$BASELINE_PROVIDER" "-Ddialogue.model=$BASELINE_MODEL" \
  "-Ddialogue.maxRequests=$BASELINE_MAX_REQUESTS" "-Ddialogue.budgetUsd=$BASELINE_BUDGET_USD" \
  "-Ddialogue.reserveUsd=$BASELINE_RESERVE_USD" "-Ddialogue.directory=$BASELINE_DIRECTORY" \
  "-Ddialogue.revision=$BASELINE_REVISION"
```

5. The test-only [request guard](src/test/java/com/mortisai/DialogueEvaluationRun.java) permits one dispatch per armed scenario. Before calling the adapter it checks the request cap and reserves the full per-attempt upper bound cumulatively. It consumes the attempt even if the response is interrupted. An exhausted limit, preflight mismatch or generation failure stops the run. The directory is created exclusively and files are never overwritten. Treat an ambiguous request as potentially billed. Reconcile it before seeking authorization for another run.
6. Preserve the request and completed files privately. The production adapters return text and do not expose usage totals through the chat interface. Put independently attributable provider-reported tokens and cost in `usage` when available, otherwise retain `null`; record any run-level billing total separately. A reservation is a limit, not measured usage. Score only completed live replies. Keep credentials, session cookies, provider dashboard exports with account identifiers, and personal data out of the evaluation records.
