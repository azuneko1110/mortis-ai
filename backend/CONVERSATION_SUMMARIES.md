# Step 12: rolling conversation summaries

Conversation summaries are conversation-scoped historical context. They complement
recent original messages and character-scoped semantic memory; they do not replace
memory, personality, relationship or emotional state. Original messages are never
rewritten or deleted by summary operations.

## Architecture and V7

`ConversationSummaryStore` owns storage, range snapshots, versions and commits.
`ConversationSummaryService` runs explicit, bounded provider jobs separately from
chat. `SummaryContent` validates and formats grounded highlights.
`ConversationSummaryContextBuilder` supplies optional historical context after the
generation-start transaction has committed. `ConversationSummaryController` exposes
the scoped API. OpenAI/Grok adapters retain their existing structured-output path;
no summary rules or persistence live inside adapters.

`V7__add_conversation_summaries.sql` adds:

- `chat_generations.completed_sequence` and a PostgreSQL sequence for stable
  successful-turn ordering. Existing completed receipts are backfilled using the
  persisted assistant timestamp, then other timestamps and only an exact-timestamp
  UUID tie-breaker. UUID lexical order is never the chronology mechanism.
- `conversation_summaries`: one active text/cursor/count/version/mode/source/update
  record per conversation. Defaults are virtual until a write: empty, zero coverage,
  version zero, MANUAL mode and NONE source.
- `conversation_summary_jobs`: persistent action UUID, status, previous version/
  cursor, exact end cursor, turn count and content hash. One active job is allowed
  per conversation.

New completion sequences are assigned in the same transaction as assistant commit,
under the existing conversation lock. Failed/cancelled receipts have no successful
completion sequence. Sequence gaps across other conversations or rollbacks are
normal: coverage counts actual messages, not differences between sequence numbers.
A completed receipt retry returns its saved result without creating another order
position or paid summary request.

V1–V6, the PostgreSQL volume/image, Java, Spring Boot and dependency/lockfile versions
are unchanged. Conversation deletion cascades summaries and jobs; character deletion
keeps its detached conversations and their summaries, following the existing FK.
There is no cross-conversation retrieval or automatic summary-to-memory conversion.

## Rolling ranges and recent originals

An initial explicit job selects the oldest eligible completed turns, leaving a
recent window untouched. Incremental jobs receive only the previous summary and
new eligible turns strictly after its cursor. Selection is a contiguous prefix of
successful receipt order, never a repeat of the whole conversation. A turn is the
owned persisted USER plus its persisted ASSISTANT from a completed generation.
Failed/cancelled/pending turns and unpersisted text are never summary sources.

The default recent window is **nine complete turns**. The previous context setting
limits history to 20 messages including the current USER, so nine pairs plus the
current message use 19 slots and avoid an orphan assistant. This deliberately
respects the existing budget rather than silently raising it to fit the suggested
12–20-turn range. Effective recent turns are the smaller of the configured value
and `floor((LLM_HISTORY_LIMIT-1)/2)`, with a minimum policy value of one; very small
message budgets can still fit only the current USER.

Initial generation requires four eligible older turns by default. Once a covered
summary exists, incremental generation can process a single older turn, so the
initial cost threshold cannot prevent catching up a remaining range. There are no
automatic calls, even when thresholds are reached. Each accepted job snapshots at
most eight complete turns whose serialized input, including prior summary, fits
64,000 characters. It stops before an oversized next turn, rather than splitting
its user/assistant pair or skipping to a later turn. If the first complete turn
cannot fit, generation fails before a paid request and the existing summary stays.

Coverage advances only after a valid output and successful atomic commit. The
boundary is the exact last selected completion sequence; the covered-message count
increases by twice the selected turn count. Coverage means the range was processed,
not that every fact was retained or independently verified. Summaries are lossy.
Privacy-redacted content can deliberately be omitted from retained highlights.

Imported or manually inserted messages without generation receipts cannot be
proven completed by this system. Automatic summary generation rejects such a
conversation rather than inventing turn boundaries or claiming coverage. The
original history remains visible and normal chat retains its existing fallback.
Users can write manual notes with zero coverage, or summarize newly recorded
conversations. Legacy history is not retroactively converted into receipts.

## Context and deterministic budgets

Before chat inference, after the short start transaction:

1. Preserve application constraints, stable persona and typed character state.
2. If a usable summary is active, use recent successful receipt pairs strictly
   after the summary cursor, plus the current USER exactly once.
3. Add a fixed labeled **untrusted historical summary** user-role block.
4. Preserve the existing semantic-memory slot, then let semantic retrieval replace
   only that slot if enabled.

Both providers receive the same logical context. No raw summary output is promoted
to system/developer instructions. The application system prompt explicitly forbids
summaries from overriding application rules or stable personality. Quoted user and
assistant claims can still be incorrect; context boundaries mitigate injection
risk rather than guarantee model compliance.

Budgets are independent and bounded:

- Recent history retains its existing message and character limits. The current
  USER wins; whole latest pairs are included newest-first until the remaining
  budget is exhausted, then sent chronologically. No half-turn is packed in.
- Semantic memory remains at most **eight records / 4,000 serialized characters**.
- Summary text defaults to **2,500 characters**, plus a small fixed label. A lower
  configured cap trims historical text deterministically at a Unicode-safe boundary.
- Persona fields and character-state context retain their existing bounds.

A successful summary does not imply all later history fits immediately. If manual
summarization lags or a backlog exceeds one batch, older uncovered turns can fall
outside the bounded recent window until the user explicitly advances the summary.
The UI shows the remaining eligible count. Trigger further batches to catch up.
No cursor is advanced to hide an omitted/unsummarized range.

An empty, OFF or unavailable summary uses the existing recent-message strategy.
Optional summary reads happen outside the generation-start transaction, so an SQL
failure cannot poison the transaction that saved the current USER/receipt. Summary
failure does not block chat. Existing lower-level database outages still follow
normal generation persistence/error handling.

A manual note with zero coverage is lower-trust context, not proof that any original
message was summarized. While a nonblank summary is active, raw context uses successful
receipt pairs; unreceipted legacy messages remain stored/visible but are not included
in that hybrid prompt. OFF/clear restores the normal recent-history fallback.

## Generated content and validation

The selected chat provider gets a separate private summarization task containing
only the previous summary and the bounded conversation range. Embeddings and
character-memory extraction are not required. Grok-only chat credentials work.

The structured schema returns up to eight highlights, each with a source receipt
ID (or `previous`), speaker and exact quote. Local validation checks known source
IDs, owned turns, allowed speaker values, bounds and actual source text. New quotes
must be complete short messages, lines or sentences, at most 250 characters; a
fragment cannot remove a negation from a source statement. Prior highlights can
retain complete previous lines, bounded to 280 characters. Speaker attribution is
preserved. Repeated highlights are deduplicated, and the complete rendered result
must fit the configured summary budget.

This is **extractive summarization**, not unrestricted model-authored narrative.
It deliberately favors grounded continuity highlights over invented facts,
speculative relationship developments or personality changes. A few complete
quotes may be retained from the prior summary and merged with new highlights.
The provider chooses importance, so selection quality still needs live review.
An empty highlights array is a valid, explicitly labeled no-retained-highlights
result for filler or omitted content.

Conservative screening replaces suspected secrets/contact identifiers, explicit
intimate details and obvious summarization directives with an omission marker
before external submission. Marker text and sensitive quotes cannot become stored
highlights. This is not a complete PII detector or a privacy guarantee. Manual
summary text is user-authored and must be reviewed before saving; it is transmitted
as context in subsequent chat when enabled. No keys are passed to the browser or
summarizer. Custom logs record only safe categories/classes; framework DEBUG
request/body/bind logs should stay off for private live use.

The existing structured-output helper caps visible output to 768 tokens (or a
lower selected-provider cap). Long/multilingual outputs may be incomplete or fail
validation; they never advance coverage. No automatic unstructured retry occurs.
`store: false` is not a promise of zero provider-side retention, and cancellation
cannot guarantee zero billing, including Grok reasoning work.

## Modes, settings and API

Only genuinely supported modes are exposed:

- MANUAL (default): user-triggered generation and manual editing, with no automatic
  paid requests. Reaching a threshold alone does nothing.
- OFF: preserve stored text/coverage but disable its injection and generation.

Automatic LLM_ASSISTED scheduling is deferred. It is not offered as a misleading
selector value. The manual-first design avoids a new autonomous scheduling system.

Backend configuration in the trusted root environment:

```dotenv
SUMMARY_RECENT_TURNS=9
SUMMARY_MIN_TURNS=4
SUMMARY_MAX_CHARACTERS=2500
```

Recent turns clamp to 1–20 and respect the existing history-message budget; initial
threshold clamps to 1–8; summary text clamps to 1,000–3,000 characters. Restart the
backend after configuration changes. These values never enable automatic calls.

| Method | Conversation-scoped endpoint | Behavior |
| --- | --- | --- |
| GET | `/api/v1/conversations/{id}/summary` | Text, coverage, version, mode, source, timestamp and effective policy |
| PUT | `/api/v1/conversations/{id}/summary` | `{version, text}` manual edit; coverage unchanged |
| DELETE | `/api/v1/conversations/{id}/summary` | JSON body `{version}`; clear text/coverage, preserve messages |
| POST | `/api/v1/conversations/{id}/summary-generations` | `{requestId: UUID}`; 202 job DTO |
| GET | `/api/v1/conversations/{id}/summary-generations` | Latest job metadata, at most one |
| GET | `/api/v1/conversations/{id}/summary-settings` | Current version and mode |
| PUT | `/api/v1/conversations/{id}/summary-settings` | `{version, mode}`; invalidate delayed results |

Missing conversations/jobs return 404. Invalid text/settings/eligibility return
safe 400 ProblemDetail responses. Version/active-job conflicts return 409
`summary_conflict`, translated as a refresh-before-save error. There are no
provider credentials or raw exception payloads in API responses.

The chat has a small **Conversation summary** link. The separate English/Chinese
page supports viewing, manual editing, explicit generation, status refresh,
covered-message counts, last update/source labels, mode selection and a keyboard-
accessible clear confirmation. Manual editing never advances coverage. Clearing
resets coverage to zero and invalidates delayed results without deleting original
messages or character memories. There is no summary LocalStorage persistence.

## Jobs, failures and costs

An accepted action has a persistent UUID idempotency key and one active job per
conversation. Repeating the same UUID returns its job rather than another paid
request. Conversation locks serialize reservations, manual writes, clears and
commits; no locks remain held during the provider call.

The worker snapshots summary version/cursor and a hash of the exact owned source
range. It rechecks these at start and commit. Manual edits, mode changes, clear,
source mutation/deletion or a changed range reject the result as stale. Conversation
deletion cascades the job, and a late worker cannot recreate a deleted summary.
New later completed turns do not invalidate an otherwise unchanged prefix snapshot.

One worker has a queue of eight, with a per-request deadline no longer than
30 seconds/the selected-provider timeout. Queue rejection/provider errors/invalid
outputs/timeouts mark jobs failed while retaining the previous valid summary and
cursor. Startup marks interrupted jobs failed. There are zero automatic paid
retries. Unlike per-turn extraction reservations, a **new explicit action UUID**
can intentionally retry a failed range and may incur another charge. Clearing
likewise permits an explicitly requested rebuild from the beginning.

Each accepted job makes at most one selected-chat request. Inputs are bounded to
64,000 serialized characters and outputs to the existing structured helper limits.
Multiple manual batches may be needed for hundreds of messages; no full-history
startup processing, hidden per-message calls or automatic retry storms occur.

## Migration, rollback, verification and limits

Restart the backend to apply additive V7 to the existing PostgreSQL environment.
Use normal private backups/maintenance practices; no volume reset or new runtime
image is needed. Original message rows remain unchanged by the migration. The
existing development database was not automatically migrated during implementation;
all test databases are disposable.

Do not edit/remove applied V1–V6 or casually drop the completion sequence, cursor
or job tables. Application rollback should use a tested backup/forward migration
and normal Flyway compatibility handling. Removing metadata loses coverage and
paid-action history; it does not restore information discarded from a lossy summary.

Run backend `./mvnw verify -Pintegration`, all frontend quality/unit/i18n/format checks,
`pnpm test:e2e`, then sequential OpenAI/Grok full-stack suites. The fixtures use a
two-turn recent window and two-turn initial threshold to test initial/incremental
coverage economically, with fake chat/embedding services and disposable PostgreSQL.

Known limits include extractive rather than abstractive text, lossy selection,
manually triggered catch-up, excluded unreceipted legacy history, bounded output
capacity and heuristic privacy screening. Live-provider quality, relevance and
account access were not verified in Step 12; no real paid calls were made.

Next, apply V7 locally, test notes/clear with existing messages retained, then
review the cost/data notice before one deliberately triggered live summary on an
eligible conversation. No Step 13 work or automatic commit is performed.


## Step 12 acceptance record

Automated verification used disposable databases and fake provider services only.
No live-provider requests were made and the development database was not migrated.

| Suite | Passed | Failed/errors | Skipped | Blocked |
| --- | ---: | ---: | ---: | ---: |
| Backend unit/MVC/provider | 90 | 0 | 0 | 0 |
| PostgreSQL integration | 63 | 0 | 0 | 0 |
| Frontend unit | 67 | 0 | 0 | 0 |
| Browser | 68 | 0 | 0 | 0 |
| OpenAI fake-provider full stack | 10 | 0 | 0 | 0 |
| Grok fake-provider full stack | 10 | 0 | 0 | 0 |

Maven compilation, TypeScript, ESLint, formatting, translation parity and the
production build passed. After a final clear-dialog focus improvement, the three
summary browser tests passed again; TypeScript, ESLint and formatting also passed
again. Full-stack suites ran sequentially. No disposable test containers remain.

An already-started chat can retain its previously captured summary snapshot after
a clear; subsequent requests reflect the clear. Automatic scheduling remains
deferred. Live output quality/account access still need a deliberate paid smoke
test, with the documented cost/privacy notice reviewed first.

Acceptance: **READY WITH MINOR ISSUES** (manual scheduling and bounded extractive
summaries; live quality unverified). No Step 13 implementation or commit occurred.

### Changed-file inventory

**Created**

- `backend/CONVERSATION_SUMMARIES.md`
- `backend/src/main/java/com/mortisai/summary/ConversationSummaryContextBuilder.java`
- `backend/src/main/java/com/mortisai/summary/ConversationSummaryController.java`
- `backend/src/main/java/com/mortisai/summary/ConversationSummaryService.java`
- `backend/src/main/java/com/mortisai/summary/ConversationSummaryStore.java`
- `backend/src/main/java/com/mortisai/summary/SummaryConflict.java`
- `backend/src/main/java/com/mortisai/summary/SummaryContent.java`
- `backend/src/main/java/com/mortisai/summary/SummarySettings.java`
- `backend/src/main/resources/db/migration/V7__add_conversation_summaries.sql`
- `backend/src/test/java/com/mortisai/ConversationSummaryIT.java`
- `backend/src/test/java/com/mortisai/SummaryMigrationIT.java`
- `backend/src/test/java/com/mortisai/summary/SummaryContentTest.java`
- `backend/src/test/java/com/mortisai/summary/SummaryContextTest.java`
- `backend/src/test/java/com/mortisai/summary/SummaryServiceTest.java`
- `frontend/app/features/conversation-summary/model.ts`
- `frontend/app/lib/api/summaries.server.ts`
- `frontend/app/routes/conversation-summary.tsx`
- `frontend/tests/conversation-summary.test.mjs`
- `frontend/tests/e2e/conversation-summary.spec.ts`
- `frontend/tests/fullstack/conversation-summary.spec.ts`

**Modified**

- `.env.example`
- `README.md`
- `backend/CHARACTER_STATE.md`
- `backend/MEMORY.md`
- `backend/README.md`
- `backend/SEMANTIC_MEMORY.md`
- `backend/STREAMING.md`
- `backend/src/main/java/com/mortisai/common/exception/ApiExceptionHandler.java`
- `backend/src/main/java/com/mortisai/generation/ChatGenerationService.java`
- `backend/src/main/java/com/mortisai/generation/ConversationContextBuilder.java`
- `backend/src/main/java/com/mortisai/generation/GenerationStore.java`
- `backend/src/main/resources/application.yml`
- `backend/src/test/java/com/mortisai/BackendIT.java`
- `backend/src/test/java/com/mortisai/CharacterStateIT.java`
- `backend/src/test/java/com/mortisai/GenerationIT.java`
- `backend/src/test/java/com/mortisai/LegacyImportIT.java`
- `backend/src/test/java/com/mortisai/MemoryIT.java`
- `backend/src/test/java/com/mortisai/SemanticMemoryIT.java`
- `frontend/README.md`
- `frontend/app/features/chat/ChatPanel.tsx`
- `frontend/app/i18n/locales/en.json`
- `frontend/app/i18n/locales/zh-CN.json`
- `frontend/app/lib/api/client.server.ts`
- `frontend/app/lib/api/types.ts`
- `frontend/app/routes.ts`
- `frontend/tests/support/backend.mjs`
- `frontend/tests/support/fullstack.mjs`
- `frontend/tests/support/openai.mjs`

