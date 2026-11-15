# Step 11: character relationship and emotional presentation

Step 12 adds independent [rolling conversation summaries](CONVERSATION_SUMMARIES.md)
with explicit paid actions. Existing personality, memory/state opt-ins and the
public SSE contract are preserved.

This is a bounded fictional roleplay behavior system, not consciousness or a
psychological assessment of the user. Stable character identity/personality stays
in the existing Character fields. Relationship, temporary emotion, memory and
recent conversation history are independent concepts.

## Persistence and defaults

Flyway `V6__add_character_state.sql` adds:

- `character_relationships`: character FK/PK, familiarity and trust (0–100),
  relationship stage, update timestamp and optimistic version.
- `character_emotions`: character FK/PK, mood, intensity (0–100), update timestamp
  and optimistic version. NEUTRAL requires zero; other moods require 1–100.
- `character_state_settings`: independent OFF/MANUAL/LLM_ASSISTED mode, consent
  timestamp and version. This is separate from memory extraction settings.
- `character_state_evaluations`: scoped job identity/status, captured versions,
  character update timestamp and validated evidence references.
- `character_state_evaluation_turns`: unique generation receipt references used
  as persistent evaluation checkpoints.

V1–V5, pgvector, Java 25 and Spring Boot 4.1.2 are unchanged. Existing characters
read as STRANGER, familiarity/trust zero, NEUTRAL/zero and MANUAL, without a backfill
or database writes on GET. Rows are created lazily on a successful write.

Character deletion cascades all state and evaluation records. Conversation deletion
leaves character-level relationship/emotion intact, while removing checkpoints for
its deleted generation receipts; those deleted turns cannot be evaluated again.
Reset clears scores/stage/emotion and returns the mode to MANUAL. It does not delete
characters, memories, conversations, messages or remaining evaluation checkpoints.

## Relationship progression

Stages: STRANGER → ACQUAINTANCE → FAMILIAR → CLOSE. Stages are selected manually,
not inferred solely from scores or promoted by the LLM. Manual changes move at
most one adjacent stage per save, except reset, which returns directly to STRANGER.
Promotion also requires minimum familiarity/trust:

| Target stage | Familiarity | Trust |
| --- | ---: | ---: |
| ACQUAINTANCE | 10 | 10 |
| FAMILIAR | 35 | 25 |
| CLOSE | 70 | 60 |

These are application design choices, not psychological measurements. Scores alone
never promote a stage. Manual selection is explicit user approval. Users may adjust
bounded scores directly or reverse a stage one step at a time. An evaluation can
lower trust without automatically reclassifying a long-standing relationship.
CLOSE implies neither romance, exclusivity, sexual consent nor obligations. There
is no romantic stage or pressure/dependence progression.

## Emotional presentation and decay

Moods: NEUTRAL, HAPPY, SAD, WORRIED, FRUSTRATED, CALM. Emotion describes the fictional
character's presentation, not the user's actual emotional condition.

Each elapsed 30-minute interval removes ten intensity points. Reads compute the
effective mood from the saved timestamp; intensity zero becomes NEUTRAL. A full
intensity of 100 returns to neutral after five hours. Future timestamps do not
increase intensity. Reads do not update rows or versions, and there are no mood
timers, scheduled decay jobs, proactive messages or continuous autonomous updates.

Manual saves anchor the displayed intensity to the save time. A genuine evaluated
mood change also establishes a new timestamp. An evaluated no-op preserves the
stored mood/intensity/timestamp, including when a stored mood has already decayed
to effective neutral. Consequently repeated evaluations cannot perpetually refresh
an unchanged temporary mood. Use **Refresh state** to view time-based changes.

## Context and personality precedence

The existing context builder appends a compact, code-generated portrayal block to
the character's stable developer guidance. It contains only validated enum names
and numbers, plus fixed instructions that stable personality and application rules
remain authoritative. The block is under 900 characters and includes the relationship
stage, familiarity/trust, effective mood and intensity, and explicit no-romance/
consent/dependence implications. No free-text evaluator output or evidence quote is
injected into chat.

OpenAI receives the existing system/developer/user history layout. Grok retains
its existing subordinate character-guidance section within the system message.
Provider adapters and their payload/SSE serialization are unchanged. The existing
memory slot/index, eight-memory/4,000-character serialized memory budget and recent
history limits remain intact. Generic/deleted-character conversations get no state
block. State reads use one joined SQL snapshot so the relationship, emotion and
mode versions cannot come from mixed committed revisions.

State/context retrieval takes place in the existing short generation-start
transaction, without external calls. A retrieval failure follows the existing
transaction rollback policy before generation. State evaluation never participates
in the visible chat pipeline, and a disabled evaluator never blocks normal chat.

## Manual controls and API

Open **Relationship and mood** from character details. The English/Simplified Chinese
page supports stage and numeric scores, mood/intensity, evaluation mode, refresh,
explicit evaluation and a keyboard-accessible reset confirmation. Form actions run
through the React Router BFF. No state is persisted in LocalStorage.

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/api/v1/characters/{id}/state` | Current effective state and versions |
| PUT | `/api/v1/characters/{id}/state` | Atomically save validated manual state/mode |
| POST | `/api/v1/characters/{id}/state/reset` | Reset using expected versions |
| GET | `/api/v1/characters/{id}/state/evaluations` | Latest scoped job, at most one |
| POST | `/api/v1/characters/{id}/state/evaluations` | Explicit evaluation, body `{requestId: UUID}`, 202 job DTO |

A manual update accepts familiarity, trust, stage, mood, intensity, mode,
relationshipVersion, emotionVersion and settingsVersion. Reset accepts the three
versions. Missing/unsupported/invalid values return safe 400 ProblemDetail responses;
missing characters/evaluations return 404. Stale writes or concurrent active work
return 409 `state_conflict`, translated as a refresh-before-save error.

All manual writes compare all expected versions and update conditionally inside a
transaction. Character row locking serializes multi-table writes and evaluation
claims; versions protect stale browser forms and delayed results. Every successful
state save advances versions, even when submitted values are unchanged. Manual
writes cannot be silently replaced by an older evaluator result.

## Evaluation modes, eligibility and cost

- OFF: no evaluation; saved portrayal state and manual controls remain available.
- MANUAL: default for every existing/new character; no LLM evaluation.
- LLM_ASSISTED: explicit opt-in, followed by a separate **Evaluate completed turns**
  action. Merely enabling the mode or completing chat never starts a paid call.

A paid evaluation reserves exactly three oldest unprocessed completed turns since
the latest opt-in. Failed/cancelled generations, incomplete replies, missing saved
assistants, deleted records and previously evaluated generation IDs are ineligible.
Generation receipt retries do not create another eligible turn. State and memory
extraction use independent checkpoints: deliberately triggering both can cost two
separate provider requests.

The request uses the currently selected OpenAI/Grok provider through the existing
structured-output helper, with no fallback provider. It sends stable personality,
current typed state and up to three completed USER/ASSISTANT excerpts, at most 700
UTF-16 units per side. Unicode truncation preserves surrogate pairs. Suspected
credentials, identifiers, contact/sensitive content and prompt directives are
conservatively filtered before submission; boundary-breaking statements remain
eligible for a trust decrease. If fewer than three safe pairs remain, the job
fails without calling the provider. This filter is not a privacy or accuracy
guarantee. The serialized evaluation input is capped at 20,000 characters.

The instruction is a private data-evaluation task, separate from character roleplay.
It does not rewrite personality, diagnose the user, run SQL, suggest arbitrary
stages or expose instructions in the chat UI. The existing Responses schema path
caps visible output to 768 tokens; the local result is capped at 5,000 characters.
The job deadline is at most 30 seconds, further bounded by the selected provider's
timeout. Reasoning work and processing before cancellation may still be billed.
`store: false` is not a guarantee of zero provider retention. Keys stay backend-only.

## Evidence and application rules

`CharacterStateEvaluator` proposes familiarity delta, trust delta, mood, intensity
and at most three evidence references. `LlmCharacterStateEvaluator` uses the existing
structured request path and validates output locally. Rules include:

- Familiarity/trust deltas are each at most two points in either direction.
- Positive familiarity requires two distinct completed interactions explicitly
  describing a shared activity or repair.
- Positive trust requires two distinct boundary-respect or repair interactions.
- Negative trust/familiarity requires an explicit boundary breach or disagreement.
- Generic greetings, message counts and compliments cannot provide progression.
- Evidence references must belong to the reserved character/batch, with exact
  USER and ASSISTANT quotes of 8–160 characters. Repeated request IDs or normalized
  repeated user quotes cannot count as distinct evidence.
- Supported cues cover conservative English/Chinese phrases for shared activity,
  boundary respect/breach, disagreement and apology/repair. Unsupported paraphrases
  or speculative output fail validation rather than earn ungrounded progression.
- Mood changes require evidence; intensity changes by at most 15 per evaluation,
  and a new mood starts at no more than 15. Positive/negative moods must correspond
  to suitable evidence kinds. An unchanged mood needs no new evidence.
- Final scores are clamped to 0–100. Evaluation never advances a relationship stage.

Evidence proves that quoted text exists, not that an event is objectively true or
that a model's interpretation is correct. The system is intentionally conservative.
Mood observations can be invalidated if decay crosses a boundary before commit.
Users retain manual control and can reset/reverse outcomes.

## Lifecycle, concurrency and failure handling

Jobs have queued/running/completed/stale/failed states. UUID idempotency keys,
character locking, a unique active-job index and unique generation checkpoints
prevent duplicate concurrent evaluations. Duplicate submissions/receipt replays do
not produce another provider call for the same reserved messages.

A worker claims the job in a short transaction, then releases locks before the
external request. There is one evaluation worker and a queue of eight. A separate
request deadline only cancels that explicit request; it does not run autonomous
mood changes. Queue rejection/failure marks the job failed. There are **zero
automatic paid retries**; reservations remain after provider failure or restart.
Startup marks interrupted queued/running jobs failed instead of replaying calls.
Manual memory/state controls can recover missed roleplay information; explicit
reprocessing of reserved failed batches is not offered in Step 11.

Before committing, the worker rechecks relationship, emotion and settings versions,
current mode, character update timestamp, job status and currently owned source
messages. Any manual edit/reset/opt-out, character edit or deleted source makes the
result stale and discards it. Recovered/failed/completed jobs cannot later write.
Successful commits persist only typed state and evidence IDs/kinds, never raw
provider output, private evaluator instructions or duplicated conversation quotes.
Custom failure logging records safe categories/classes, not conversation content.
Normal framework DEBUG request/body/bind logging should stay off for private traffic.

## Migration, rollback and verification

Restart the backend to apply V6 to the existing pgvector PostgreSQL environment.
No volume reset, image change, package upgrade or live-data test is required.
The implementation tests use disposable databases; the development database was
not migrated automatically. Preserve ordinary backups before applying migrations.

V6 is additive; do not edit V1–V5 or remove an applied Flyway migration. Roll back
application code against a restored/tested backup or design a separate forward
migration if state data must be removed. Do not casually drop state tables or
checkpoints: doing so loses state, versions and paid-request history. Downgrading
may require normal Flyway compatibility handling, and is not an automatic action.

Run backend `./mvnw verify -Pintegration`. Run frontend typecheck, lint, format,
unit, translation and browser checks, then sequential OpenAI/Grok full-stack suites.
They verify persistence, bounds, decay, typed context, opt-in, evidence, checkpoints,
concurrency, reset/cascade behavior, stale results and unchanged memory/streaming/
Stop/Retry flows with fake providers. There is no paid API dependency in tests.

Known limits: single-user character scoping is not multi-user authentication;
stages require manual approval; evidence cues miss paraphrases and nuanced
interactions; filtering cannot guarantee privacy; failed paid batches are not
replayed; model compliance/personality quality needs live verification. No real
provider calls were made during Step 11. No Step 12 work or automatic commit is
performed. Next, apply V6 locally and test manual controls and cross-chat portrayal
before deliberately opting into one paid evaluation with reviewed content.

## Local acceptance results

| Check | Passed | Failed | Skipped | Blocked |
| --- | ---: | ---: | ---: | ---: |
| Backend unit/MVC/provider tests | 79 | 0 | 0 | 0 |
| PostgreSQL/pgvector integration tests | 51 | 0 | 0 | 0 |
| Frontend unit tests | 64 | 0 | 0 | 0 |
| Production browser regressions | 65 | 0 | 0 | 0 |
| Full stack, fake OpenAI | 8 | 0 | 0 | 0 |
| Full stack, fake Grok | 8 | 0 | 0 | 0 |

TypeScript, ESLint, formatting, translation parity, Maven packaging, production
build and Git whitespace checks passed. The initial test compilation needed two
compound `var` declarations split; the initial reset keyboard test needed to wait
for the preceding save's loader revalidation. The final complete runs passed.
There are no blocked checks. Real-provider verification was not executed.
Previous migrations, runtime versions, dependencies, lockfiles and the development
volume are preserved. Test databases were disposable. No commit was created.

## Step 11 file inventory

Created:

- `backend/CHARACTER_STATE.md`
- `backend/src/main/java/com/mortisai/characterstate/CharacterState.java`
- `backend/src/main/java/com/mortisai/characterstate/CharacterStateController.java`
- `backend/src/main/java/com/mortisai/characterstate/CharacterStateEvaluator.java`
- `backend/src/main/java/com/mortisai/characterstate/CharacterStateService.java`
- `backend/src/main/java/com/mortisai/characterstate/LlmCharacterStateEvaluator.java`
- `backend/src/main/java/com/mortisai/characterstate/StateConflict.java`
- `backend/src/main/java/com/mortisai/characterstate/StateEvaluationStore.java`
- `backend/src/main/java/com/mortisai/characterstate/StateEvaluationWorker.java`
- `backend/src/main/java/com/mortisai/characterstate/StateEvidence.java`
- `backend/src/main/resources/db/migration/V6__add_character_state.sql`
- `backend/src/test/java/com/mortisai/CharacterStateIT.java`
- `backend/src/test/java/com/mortisai/characterstate/CharacterStateTest.java`
- `backend/src/test/java/com/mortisai/characterstate/StateEvaluationWorkerTest.java`
- `backend/src/test/java/com/mortisai/characterstate/StateEvidenceTest.java`
- `frontend/app/features/character-state/model.ts`
- `frontend/app/lib/api/character-state.server.ts`
- `frontend/app/routes/character-state.tsx`
- `frontend/tests/character-state.test.mjs`
- `frontend/tests/e2e/character-state.spec.ts`
- `frontend/tests/fullstack/character-state.spec.ts`

Modified:

- `README.md`
- `backend/MEMORY.md`
- `backend/README.md`
- `backend/SEMANTIC_MEMORY.md`
- `backend/STREAMING.md`
- `backend/src/main/java/com/mortisai/common/exception/ApiExceptionHandler.java`
- `backend/src/main/java/com/mortisai/generation/ConversationContextBuilder.java`
- `backend/src/main/java/com/mortisai/generation/GenerationStore.java`
- `backend/src/test/java/com/mortisai/BackendIT.java`
- `backend/src/test/java/com/mortisai/GenerationIT.java`
- `backend/src/test/java/com/mortisai/LegacyImportIT.java`
- `backend/src/test/java/com/mortisai/MemoryIT.java`
- `backend/src/test/java/com/mortisai/SemanticMemoryIT.java`
- `frontend/README.md`
- `frontend/app/i18n/locales/en.json`
- `frontend/app/i18n/locales/zh-CN.json`
- `frontend/app/lib/api/client.server.ts`
- `frontend/app/lib/api/types.ts`
- `frontend/app/routes.ts`
- `frontend/app/routes/characters-detail.tsx`
- `frontend/tests/support/backend.mjs`
- `frontend/tests/support/openai.mjs`
