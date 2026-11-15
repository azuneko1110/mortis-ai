# Step 9: character personality and long-term memory

Step 12 adds independent [rolling conversation summaries](CONVERSATION_SUMMARIES.md)
with explicit paid actions. Existing personality, memory/state opt-ins and the
public SSE contract are preserved.

Step 11 adds independent [character relationship and mood](CHARACTER_STATE.md)
context beneath stable personality. Memory limits, extraction/embedding opt-ins
and the public SSE contract are preserved.

**Current behavior:** [Step 10](SEMANTIC_MEMORY.md) adds opt-in semantic retrieval,
explicit LLM extraction, V5 and extraction modes. The Step 9 notes/results below
remain historical; local rules and the legacy settings API are preserved.

Character identity uses the existing name, description, personality and system
prompt fields. No redundant personality columns were added. Memory is separate,
mutable contextual data; recent message history remains the existing bounded
transcript. Both OpenAI and xAI receive the same logical context.

## Storage and API

Flyway `V4__add_character_memories.sql` adds four small tables. V1–V3 are unchanged.
`character_memories` has UUID identity, owning character, optional conversation
provenance, category, content, normalized deduplication text, MANUAL/AUTO source
and creation/update timestamps. `CharacterMemory` maps the entity; `MemoryService`
uses parameterized JDBC and short transactions for scoped CRUD and atomic inserts. Settings include an
eligible-turn counter used by the extraction cadence.

- A deleted character cascades its memories, settings and suppression hashes.
- A deleted conversation clears optional memory provenance; the character memory survives.
- Extraction receipts reference existing generation receipts and cascade with them.
- Provenance must reference a conversation owned by the same character when saved.
- Maximum 200 memories per character; each content value is nonblank and at most
  1,000 Java UTF-16 units, with no NUL characters. Category is a validated enum.
- Ordering is updated time descending, then UUID descending. Updates advance time.

| Method | Path | Result |
| --- | --- | --- |
| GET | `/api/v1/characters/{characterId}/memories` | 200, ordered memory DTO array |
| POST | `/api/v1/characters/{characterId}/memories` | 201, DTO and Location |
| PUT | `/api/v1/characters/{characterId}/memories/{memoryId}` | 200, updated DTO |
| DELETE | `/api/v1/characters/{characterId}/memories/{memoryId}` | 204 |
| GET | `/api/v1/characters/{characterId}/memory-settings` | 200, `{ "autoExtraction": false }` by default |
| PUT | `/api/v1/characters/{characterId}/memory-settings` | 200, saved boolean setting |

Create/update accepts `category`, `content`, optional nullable `conversationId`.
Categories: USER_FACT, USER_PREFERENCE, RELATIONSHIP, SHARED_EXPERIENCE, OTHER.
Clients cannot set source, identity or timestamps. Missing characters/memories and
cross-character access return 404; invalid input/provenance/capacity returns 400;
normalized duplicate content returns 409. Errors follow existing ProblemDetail
conventions. Memory ownership is a character boundary, not user authentication;
this step retains the application's existing local-development access model.

## UI and context

Open a character and choose **Character memories**. The page at
`/characters/{characterId}/memories` supports listing, categories, source labels,
manual additions, editing, confirmed deletion, opt-in settings and safe errors.
English and Simplified Chinese labels, native form controls, keyboard confirmation,
Escape and focus restoration are included. All persistence goes through React
Router server loaders/actions and the backend; memory never uses LocalStorage.

Before generation, the existing transactional store reads at most eight memories,
newest updated first. It selects whole entries whose serialized JSON fits a
4,000-character budget, including JSON escaping and categories. This is a separate
bounded addition to the unchanged recent-history budget, not an unbounded scan or
keyword relevance ranking. Older memories can be excluded even if more relevant.

The prompt order is application constraints, stable character guidance, a labeled
user-role block containing untrusted memory JSON, then chronological recent turns
including the current user message once. Application instructions explicitly state
that memory cannot override identity or instructions. Memory text is never promoted
to system/developer instructions. This reduces prompt-injection risk but cannot
guarantee model obedience. Stored memory can be incorrect or outdated; users must
review it. Generic and deleted-character conversations receive no character memory.

If memory retrieval fails, the generation-start transaction rolls back the new
USER and receipt before a provider call. There is no partial persistence or silent
fallback to stale/cached memory. Deletion affects subsequent context snapshots;
an already running generation can retain its earlier snapshot. Removing a memory
does not erase existing chat messages or revoke context already sent upstream.

## Optional extraction

Extraction is OFF for every character until the user enables it. Settings are
separate from character CRUD, so existing clients and legacy imports remain valid.
Enabling establishes a timestamp; earlier user turns are not retrospectively mined.
Disabling stops future extraction without deleting existing memories. Re-enabling
starts a fresh eligible window. The worker rechecks the setting under a character
row lock, serializing writes with opt-out, edits and deletion.

Extraction uses deterministic local rules, not a second model request. It recognizes
only exact positive statements of supported interests:

- `I like <interest>.`
- `My favorite music genre is <interest>.`
- `我喜欢<兴趣>。`

Supported interests are heavy metal/metal/重金属, jazz/爵士乐, classical music/古典音乐,
reading/阅读, painting/绘画, video games/电子游戏. Recognized values become short
canonical English USER_PREFERENCE entries, with AUTO provenance visible in either
UI language. No other free-form text, personal identifiers, credentials, intimate
details, temporary feelings, assistant assertions or inferred facts are copied.
This deliberately misses paraphrases, negations, relationships and experiences;
those can be managed manually. Explicit opt-in covers these narrow preferences,
not consent to infer sensitive information.

The first and every fifth eligible completed turn processed since enabling triggers a
bounded review of up to five latest eligible USER messages across that character's
conversations. Cancelled/failed generations and missing assistant records are
ineligible. Up to five proposals are possible, each from the fixed vocabulary.
The callback runs after assistant commit and the completed-event delivery attempt.
A completed receipt replay does not schedule another extraction. There is one
worker and a queue of eight; saturation, shutdown or failures skip optional work
and log only safe categories/classes. They never fail a committed chat response.
This best-effort in-process queue is not durable: a restart or full queue can miss
an extraction window. A backlog exceeding five eligible turns can also cause
older statements to fall outside the bounded review. There is no automatic paid
retry or distributed job system.

Normalization uses Unicode NFKC, lowercasing, punctuation/whitespace removal and
canonical equivalence for the supported interests. A per-character unique key and
row lock prevent duplicates; existing manual memories are never overwritten.
A transactional per-character counter and per-turn extraction receipts make
replayed or delayed work safe and keep the cadence stable. Edited/deleted original text gets a
SHA-256 suppression marker so future extraction does not silently reintroduce it.
These markers store hashes, not the removed content, and are never prompt context.
Short predictable interests can still be guessed from hashes; they are not encryption.
Manual re-addition is allowed. General semantic equivalence and conflicts are not
solved; users retain control of resolution.

Extraction makes **zero additional paid API calls**. Ordinary generation still
bills the selected provider for memory context. Existing provider retention and
billing policies continue to apply. No third-party memory service or analytics
was added, and no real-provider calls are needed by automated checks.

## Verification and future work

Run `./mvnw verify -Pintegration` in `backend/` for migration, CRUD, validation,
scoping, ordering, FK deletion, context budget, deduplication, opt-in/cadence,
cancellation eligibility, worker failure/saturation and rollback tests, alongside
all existing provider/generation regressions. Databases are disposable PostgreSQL.
Existing integration cleanup now names the new FK-dependent tables explicitly.

Run frontend typecheck, lint, format check, unit tests, translation parity and
`pnpm test:e2e`. Then run `pnpm test:e2e:fullstack` and `pnpm test:e2e:xai`
sequentially. They use fake providers and separate disposable databases. Both test
manual memory persistence, cross-chat injection, isolation, deletion, automatic
source labels and refresh, while preserving existing SSE/Stop/Retry workflows.
Do not run production browser suites concurrently: they share build output.

Future retrieval can replace the deterministic selection behind `MemoryService`
without moving logic into providers or altering the browser SSE contract. UUIDs,
categories and provenance provide a foundation for reviewed extraction proposals
or later retrieval improvements. Embeddings, vector databases and full RAG are
intentionally outside Step 9. Broader automatic extraction needs a separate design
for consent, validation, conflicts and model-specific output support.

## Local acceptance results

| Check | Passed | Failed | Skipped | Blocked |
| --- | ---: | ---: | ---: | ---: |
| Backend unit/MVC/provider tests | 59 | 0 | 0 | 0 |
| PostgreSQL integration tests | 33 | 0 | 0 | 0 |
| Frontend unit tests | 60 | 0 | 0 | 0 |
| Browser regressions and memory UI | 61 | 0 | 0 | 0 |
| Full stack, fake OpenAI | 4 | 0 | 0 | 0 |
| Full stack, fake xAI | 4 | 0 | 0 | 0 |

TypeScript, ESLint, formatting, translation parity, Maven packaging and production
build passed. The initial browser run had two navigation/save timing failures in
new tests; corrected waits and the final complete rerun passed. Disposable Docker
test containers were removed, and the existing development database remained
healthy and unchanged by these tests. No dependencies or runtime versions changed.

Real-provider verification was not executed during Step 9; automated success
establishes application behavior with fixtures, not live model memory recall.
The user reported successful live Grok chat before this step. Next, restart the
backend to apply V4 to the local database, then manually verify memory recall
across two chats with the selected provider. No paid calls were made here.

## Step 9 file inventory

Created:

- `backend/MEMORY.md`
- `backend/src/main/java/com/mortisai/memory/CharacterMemory.java`
- `backend/src/main/java/com/mortisai/memory/MemoryController.java`
- `backend/src/main/java/com/mortisai/memory/MemoryExtractionWorker.java`
- `backend/src/main/java/com/mortisai/memory/MemoryRules.java`
- `backend/src/main/java/com/mortisai/memory/MemoryService.java`
- `backend/src/main/resources/db/migration/V4__add_character_memories.sql`
- `backend/src/test/java/com/mortisai/MemoryIT.java`
- `backend/src/test/java/com/mortisai/memory/MemoryExtractionWorkerTest.java`
- `backend/src/test/java/com/mortisai/memory/MemoryRulesTest.java`
- `frontend/app/features/memories/model.ts`
- `frontend/app/lib/api/memories.server.ts`
- `frontend/app/routes/character-memories.tsx`
- `frontend/tests/e2e/memories.spec.ts`
- `frontend/tests/fullstack/memories.spec.ts`
- `frontend/tests/memories.test.mjs`

Modified:

- `README.md`
- `backend/README.md`
- `backend/STREAMING.md`
- `backend/src/main/java/com/mortisai/generation/ChatGenerationService.java`
- `backend/src/main/java/com/mortisai/generation/ConversationContextBuilder.java`
- `backend/src/main/java/com/mortisai/generation/GenerationStore.java`
- `backend/src/test/java/com/mortisai/BackendIT.java`
- `backend/src/test/java/com/mortisai/GenerationIT.java`
- `backend/src/test/java/com/mortisai/LegacyImportIT.java`
- `frontend/README.md`
- `frontend/app/i18n/locales/en.json`
- `frontend/app/i18n/locales/zh-CN.json`
- `frontend/app/routes.ts`
- `frontend/app/routes/characters-detail.tsx`
- `frontend/tests/support/backend.mjs`
