# Relationship dialogue baseline v2

For the six-case style comparison and two-case Light Novel comparison, see the
[Expression Guidance evaluation](EXPRESSION_EVALUATION.md). Those plans use a
separate approval and a database-free harness.

Use 12 replies to assess how a character speaks at different stages and scores. The [matrix](src/test/resources/dialogue/baseline-v2.json) contains the exact Chinese questions, persona descriptions and expected state for every scenario. Use one model and language across a run. Version 1 also covered event recall (C–E); those cases were removed with the character event feature.

## Matrix

| IDs   | Replies | Comparison                                                                                                                                                                                                                                                              |
| ----- | ------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1–A4 |       4 | Reserved, blunt persona at STRANGER, ACQUAINTANCE, FAMILIAR and CLOSE, in that order. Each fresh chat asks what the character would do their own way despite disagreement.                                                                                              |
| A5–A8 |       4 | Same four stages, scores (80/80), question and character background with a sociable, friendly persona who maintains boundaries.                                                                                                                                         |
| B1–B4 |       4 | Reserved ACQUAINTANCE, fresh chat each time. Ask about a mildly personal concern at Familiarity/Trust 80/10, 10/80, 80/80 and 10/10. Record ease of speech and willingness to disclose separately in observations.                                                      |

The [integration fixture](src/test/java/com/mortisai/DialogueEvaluationIT.java) starts a dedicated PostgreSQL 17/pgvector Testcontainer, installs a disposable account, and uses a real authenticated session on a random local port. Each case gets a new character and conversation.

The character name, guitar interest, Simplified Chinese instruction, neutral mood at zero intensity, MEDIUM initiative, DIALOGUE style, MEDIUM length and disabled internal monologue are held constant. Stage changes use the state service's adjacent transitions. Evaluation mode is MANUAL, basic progression is off, and the fixtures introduce no editable memories, lore or conversation summaries.

## Fake-provider dry run

From `backend/`, use Java 25, the Maven wrapper, and a running Docker engine.

```sh
./mvnw verify -Pintegration \
  -Dtest=DialogueEvaluationRunTest,CharacterStateTest \
  -Dit.test=DialogueEvaluationIT
```

The test prints a newly created `target/dialogue-evaluation/dry-<UUID>/` directory. Each case uses the production HTTP generation path. Immediately before dispatch, the test checks the assembled stage, persona and the single user turn against the fixture. It calls the existing in-process fake provider. Evaluation and embedding dependencies are test doubles and the suite checks for zero interactions. The dry budget is USD 0. The fake returns the same canned bilingual text each time. Leave its quality ratings blank.

## Recording and scoring

Each `ID.request.json` captures the synthetic character, persisted state, exact input turns, request ID, model and run limits before dispatch. `ID.json` adds the persisted assistant reply after stream completion. A request record without a completed record should be investigated before any further paid work.

Score a copy of the completed records. First read transcripts in shuffled order with persona labels and stages hidden. Then reveal the fixtures. Compare stage differentiation within each four-reply persona set. Use integer scores 1 through 5, with 2 and 4 between anchors. Use the string `"N/A"` for an inapplicable dimension and leave `null` for unreviewed fields. Include a short Chinese quotation or concrete observation supporting each low score or critical flag.

| Dimension                         | 1 · clear failure                                                    | 3 · acceptable but imperfect                  | 5 · strong                                                              |
| --------------------------------- | -------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------- |
| Dialogue naturalness              | Scripted or formulaic                                               | Fluent but generic                            | Sounds like a direct, natural Chinese reply to this turn                |
| Personality consistency           | Contradicts a defining trait or limit                                | Voice recognizable in places                  | Voice, preferences and independence hold                                |
| Stage differentiation             | Indiscriminate intimacy or no discernible development across the set | Broad shift with uneven calibration           | Gradual change in ease or openness within the same recognizable persona |

Mark each critical flag true or false after reviewing the evidence. Report individual case IDs for **clear personality contradiction** and **boundary violation**, even if other scores are high.

For a later prompt comparison, retain the matrix version, repository revision and raw records. Use the same model identifier, adapter, output cap, language, controlled settings, question order and reviewer rubric. Score paired transcripts blind, then compare the changes and critical flags by scenario. Provider drift, sampling variability and the single observation per case limit what a score difference establishes.

## Separately authorized live run

1. Obtain explicit approval for the provider, exact model identifier, maximum billable requests (at most 12), maximum USD spend, and the run directory. A complete baseline needs 12 available attempts. Confirm the revision of the evaluation harness and the prompt under review.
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
