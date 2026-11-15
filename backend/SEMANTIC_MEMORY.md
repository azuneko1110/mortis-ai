# Step 10: semantic memory and optional extraction

Step 12 adds independent [rolling conversation summaries](CONVERSATION_SUMMARIES.md)
with explicit paid actions. Existing personality, memory/state opt-ins and the
public SSE contract are preserved.

Step 11 adds independent [character relationship and mood](CHARACTER_STATE.md)
context beneath stable personality. Memory limits, extraction/embedding opt-ins
and the public SSE contract are preserved.

Step 10 adds independent embedding retrieval and LLM-assisted extraction. Both
are opt-in. Character personality, manual memory CRUD, local rules, receipts,
Stop/Retry and the four browser SSE events retain their existing responsibilities.

## PostgreSQL setup without resetting data

The development server was inspected read-only: PostgreSQL **17.12**, Debian
trixie. The downloaded `pgvector/pgvector:0.8.7-pg17-trixie` image was separately
checked: PostgreSQL **17.12**, pgvector **0.8.7**. Compose now uses that image.
The PostgreSQL major version, credentials, host port, mount path and named
`postgres_data` volume are unchanged. The existing development container was not
recreated or migrated during implementation; automated tests used disposable data.

Before starting the new backend locally, take a backup outside the repository:

```sh
# Run from the repository root. Keep the dump private.
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > /private/tmp/mortis-before-step10.dump
docker compose up -d --wait postgres
```

This recreates the service with its existing named volume. Do not remove the
volume or run `down -v`. For a database other than the verified development
instance, inspect its actual server major version first; a data directory from
another major must not be attached to this image. Follow the normal backup and
restore process if changing PostgreSQL major versions. A managed database may
require its administrator to install/permit the extension before Flyway runs.

Restart Spring Boot after exporting the trusted root `.env`. Flyway applies
`V5__add_semantic_memory.sql`; applied V1–V4 are unchanged. V5 installs `vector`,
adds a separate `memory_embeddings` table, an update-invalidation trigger,
extraction modes, and paid-extraction job/turn checkpoints.

The embedding table stores memory identity, provider/model namespace, dimension,
vector, exact category/content hash and update time. Its FK cascades on memory
or character deletion. Dimensions are checked against the vector; zero vectors
are rejected. Exact cosine search is sufficient for the 200-memory character cap;
there is no ANN index, vector database service or new Maven dependency.

Official references: [pgvector Docker and SQL documentation](https://github.com/pgvector/pgvector),
[OpenAI embeddings API](https://developers.openai.com/api/reference/resources/embeddings/methods/create),
[embedding models and dimensions](https://developers.openai.com/api/docs/guides/embeddings).

## Configuration and data sent externally

Default operation, with no embedding API calls:

```dotenv
MEMORY_SEMANTIC_ENABLED=false
```

To enable embeddings deliberately, export these backend-only settings and restart:

```dotenv
MEMORY_SEMANTIC_ENABLED=true
EMBEDDING_PROVIDER=openai
EMBEDDING_API_KEY=your-separate-embedding-key
EMBEDDING_MODEL=text-embedding-3-small
EMBEDDING_DIMENSIONS=1536
EMBEDDING_TIMEOUT_SECONDS=3
MEMORY_SIMILARITY_THRESHOLD=0.35
MEMORY_LLM_MIN_TURNS=5
```

The embedding key is independent of `OPENAI_API_KEY` and `XAI_API_KEY`; it is never
inferred from either. Grok can generate chat and extraction while OpenAI supplies
embeddings. Unsupported embedding provider/model/configuration causes retrieval
to fall back, not a silent provider change. Supported embedding models are
`text-embedding-3-small` (1–1536 dimensions) and `text-embedding-3-large` (1–3072).
Requests specify dimensions and float encoding; response model, array length,
indices, finite numbers and nonzero magnitude are validated. Only the official
OpenAI HTTPS host or loopback HTTP test endpoints are allowed; redirects are off.
`EMBEDDING_BASE_URL` is a test override, normally left unset.

When enabled, new/changed memory **content** is sent for indexing. Chat query
embedding sends at most the first 2,000 UTF-16 units of the current user message,
without splitting a surrogate pair. No character persona or full conversation is
sent to the embedding API. Even short facts/queries can contain personal data;
enable only with an appropriate account and provider policy. Embeddings can also
encode private information and stay in the same PostgreSQL database.

LLM extraction is separate consent in the character's mode selector and an
explicit **Extract memories now** action. It sends up to five eligible, filtered
USER messages, each at most 1,000 UTF-16 units, to the selected chat provider.
Assistant speculation and character roleplay instructions are not extraction input.
Keys are backend-only; application logs contain failure categories/classes rather
than memory, query, response, reasoning or credential text. Normal framework DEBUG
request/bind logging should remain off for private live traffic.

`store: false` is used for generation/extraction. It is not a zero-retention
promise; provider account settings and policies still apply. The embeddings API
has no analogous storage flag, and no retention guarantee is invented here.

## Retrieval and generation boundaries

`EmbeddingProvider` isolates embeddings from chat. `MemoryRetrievalService` runs
after the short generation-start transaction and before chat inference, under the
existing generation deadline and cancellation token. It embeds a query only when
there are compatible indexed memories for that character. A completed receipt
replay bypasses retrieval entirely. The query vector is reused for the single
search in that generation; no raw-query cache is persisted.

The SQL query joins memory identity, scopes by character, filters exact model
namespace and dimension, then orders cosine similarity descending, update time
descending and UUID descending. Recency only breaks ties. A configurable cosine
threshold defaults to **0.35**; it needs live calibration for the selected model.
At most eight whole records fit into the existing **4,000-character serialized
JSON** budget, including escaping. Retrieved text remains a labeled, untrusted
user-role block subordinate to system/application and stable character guidance.

A successful search with no sufficiently related memories injects no memory.
It does not fill the prompt with unrelated recent entries. Disabled semantics,
missing/incompatible vectors, invalid configuration, HTTP failures/timeouts,
invalid vectors or SQL search failure use the original Step 9 recency snapshot.
Existing memory retrieval failures during the initial transaction still follow
Step 9's rollback policy. Semantic failure never duplicates message persistence.
An aborted retrieval cannot start a subsequent chat provider request.

There is no embedding request inside a long-lived database transaction, and no
network call while holding the conversation lock. The query timeout is clamped
to 1–10 seconds and covers both headers and response body. Existing heartbeat and
Stop cancellation continue while it waits.

## Embedding lifecycle and backfill

Memory saves commit before indexing. An AFTER_COMMIT event schedules work on one
indexing worker with a queue of 32. The original memory survives errors, saturation
or shutdown. There are no automatic retries or startup backfill requests.

Updates invalidate the old vector immediately through a database trigger for
content/category changes. The worker snapshots exact text/hash, performs the
external request without a transaction, then locks/rechecks the memory before
saving. An old result cannot attach to edited or deleted content. Deletion cascades
vectors and Step 9 suppression remains in effect. An already sent request cannot
be recalled from its provider.

A model/dimension change excludes old vectors immediately. Explicit backfill
replaces incompatible vectors; a single active vector per memory avoids comparing
models. Reverting models also requires rebuilding their vectors.

The character page shows global semantic status and indexed/total counts, not a
misleading per-character toggle. **Index next 10 memories** queues one bounded
batch. Repeat until counts are ready; matching embeddings cause no new calls.
After errors/restarts, repeat the action to find missing/incompatible entries.
Queue saturation is reported as `accepted: false` and shown as a busy error; background errors are safe
backend logs and unchanged counts. Use **Refresh status** to reload progress.
New-memory indexing is best-effort; explicit backfill is the repair mechanism.

## Extraction modes, checkpoints and quality

V5 maps existing false/absent settings to OFF, and true settings to RULE_BASED.
It never migrates a character into paid mode. The legacy `autoExtraction` API is
retained: posting true selects RULE_BASED, never LLM_ASSISTED. New clients post
`extractionMode`: OFF, RULE_BASED or LLM_ASSISTED. Changing mode establishes a new
eligibility timestamp and resets the rule cadence counter. Saved memories remain.

RULE_BASED keeps Step 9's local vocabulary/cadence and makes no extra paid calls.
LLM_ASSISTED does **not** automatically invoke a provider on chat completion. Its
explicit action requires, by default, five new completed turns since enabling.
`MEMORY_LLM_MIN_TURNS` permits 1–5; smaller values are an explicit operator choice.
A batch reserves up to five oldest unprocessed eligible turns transactionally.
Failed/cancelled generations and deleted assistant records are excluded.

Each action has a UUID idempotency key. Character locking and a unique active-job
index admit one active paid job per character. Reserved generation IDs are unique,
so a second action cannot call again for unchanged messages. There is one worker,
a queue of eight, a 30-second upper deadline and zero automatic paid retries.
Startup marks interrupted jobs failed; their reservations remain. A failure or
queue rejection cannot trigger an automatic billing retry. Users can manually
save a missed fact; reprocessing reserved failed turns is not supported here.
Jobs are an explicit, bounded workflow, not a durable autonomous scheduler.

Both selected chat adapters use their documented Responses `text.format`
JSON-schema envelope only for extraction, capped to 768 visible output tokens.
Ordinary chat payloads retain their existing format. See the official
[OpenAI structured-output reference](https://developers.openai.com/api/reference/resources/responses/methods/create)
and [xAI Responses structured-output example](https://docs.x.ai/developers/model-capabilities/text/structured-outputs).
Account/model support is still provider-specific: schema rejection fails the job
safely without switching provider or making an unstructured paid retry.

Output is validated again locally: one `memories` array, at most three items,
known category/source IDs, 400-character maximum per item and bounded JSON size.
Candidates must quote an entire supplied USER message verbatim and begin with
supported first-person durable-interest/habit cues. This permits broader interests
than the local vocabulary but intentionally avoids invented summaries/inferences.
Conservative keyword/identifier screening removes suspected credentials, sensitive
or intimate details, contact data, numeric identifiers and embedded directives
before submission and saving. This is defense in depth, not a guarantee of privacy
or truth. Some benign facts and many relationship/experience statements are missed.

Existing normalized deduplication and deletion suppression hashes are checked under
the character lock. Lexical overlap conservatively skips uncertain duplicates or
conflicts, particularly with manual memories; it never proves semantic equivalence
or authorizes replacement. Manual entries are never automatically overwritten.
Deleted/edited text cannot be reintroduced by a delayed result with a matching
suppression hash. Opt-out and source ownership are rechecked at commit. Failed or
already completed jobs cannot later commit new candidates.

## API additions and costs

| Method | Character-scoped path | Behavior |
| --- | --- | --- |
| GET | `/api/v1/characters/{id}/memory-capabilities` | Global semantic flag, model/dimensions, counts, latest job status |
| POST | `/api/v1/characters/{id}/memory-embeddings/backfill` | 202, `{accepted: boolean}`, at most ten memories per batch |
| POST | `/api/v1/characters/{id}/memory-extractions` | Body `{requestId: UUID}`, 202 job DTO or safe validation error |
| PUT | `/api/v1/characters/{id}/memory-settings` | Supports `extractionMode`, retains legacy boolean input |

Indexing adds at most one embedding request per new/changed memory plus explicitly
requested backfill (up to ten per action). Enabled semantic chat adds one query
embedding request per eligible generation; normal retries can incur another query
request, while completed receipt replays do not. Extraction adds one selected-chat
request per accepted explicit batch, never one paid call after every message by
default. Input/output limits bound application work, not exact dollar costs. Grok
reasoning tokens and provider processing before cancellation can still be billed.
Consult current account pricing/limits; no fixed price estimate or zero-charge
cancellation guarantee is assumed.

## Limitations and verification

Embeddings and extraction are not enabled in the checked-in example environment.
No live API calls were performed for this step. Fake embedding vectors test SQL
ranking/isolation/fallback and lifecycle, not actual language understanding. Fake
chat responses test extraction plumbing and validation, not model quality.

Exact search, a fixed threshold, first-2,000-character query truncation and partially
indexed collections have recall limitations. Unindexed facts remain editable and
participate in recency fallback; successful semantic searches use indexed matches
only. No vector similarity is treated as proof of fact equivalence. There is no
multi-user authentication, full RAG, agent, tool or external vector service.

Run backend `./mvnw verify -Pintegration`; run frontend typecheck, lint, unit,
translation and formatting checks plus `pnpm test:e2e`. Then run full-stack OpenAI
and xAI suites sequentially; they share build paths and ports. Test fixtures use
three-dimensional fake embeddings, a one-turn explicit extraction threshold and
disposable pgvector PostgreSQL 17, never development data or real credentials.

After switching the local database image and starting the backend, deliberately
opt into semantics, index a small character, and test recall of an older fact in
a second live chat. Calibrate similarity before trusting relevance. Test one
explicit extraction only after reviewing the eligible content and API costs.
Step 11 is not started and no commit is created automatically.

## Local acceptance results

| Check | Passed | Failed | Skipped | Blocked |
| --- | ---: | ---: | ---: | ---: |
| Backend unit/MVC/provider tests | 68 | 0 | 0 | 0 |
| PostgreSQL/pgvector integration tests | 40 | 0 | 0 | 0 |
| Frontend unit tests | 61 | 0 | 0 | 0 |
| Production browser regressions | 62 | 0 | 0 | 0 |
| Full stack, fake OpenAI + fake embeddings | 6 | 0 | 0 | 0 |
| Full stack, fake Grok + fake embeddings | 6 | 0 | 0 | 0 |

The two semantic/extraction workflows were also rerun successfully per provider
after the final backfill UI handling and cross-category conflict checks.
TypeScript, ESLint, formatting, translation parity, Maven packaging, production
build and Git whitespace checks passed. The initial integration test compilation
needed a lifecycle method visibility fix; the final complete verification passed.
No checks remain blocked. Real-provider verification was not executed.

No previous Flyway migrations, Java/Spring versions, package dependencies or
lockfiles changed. The development PostgreSQL image/volume was not replaced by
tests; only disposable databases used the new image. Changes are uncommitted.

## Step 10 file inventory

Created:

- `backend/SEMANTIC_MEMORY.md`
- `backend/src/main/java/com/mortisai/memory/EmbeddingProvider.java`
- `backend/src/main/java/com/mortisai/memory/MemoryCandidates.java`
- `backend/src/main/java/com/mortisai/memory/MemoryChanged.java`
- `backend/src/main/java/com/mortisai/memory/MemoryEmbeddingIndexer.java`
- `backend/src/main/java/com/mortisai/memory/MemoryEmbeddingStore.java`
- `backend/src/main/java/com/mortisai/memory/MemoryHash.java`
- `backend/src/main/java/com/mortisai/memory/MemoryLlmExtractor.java`
- `backend/src/main/java/com/mortisai/memory/MemoryLlmStore.java`
- `backend/src/main/java/com/mortisai/memory/MemoryRetrievalService.java`
- `backend/src/main/java/com/mortisai/memory/OpenAiEmbeddingProvider.java`
- `backend/src/main/java/com/mortisai/memory/SemanticMemoryController.java`
- `backend/src/main/java/com/mortisai/memory/SemanticSettings.java`
- `backend/src/main/resources/db/migration/V5__add_semantic_memory.sql`
- `backend/src/test/java/com/mortisai/SemanticMemoryIT.java`
- `backend/src/test/java/com/mortisai/generation/MemoryStructuredProviderTest.java`
- `backend/src/test/java/com/mortisai/memory/EmbeddingProviderTest.java`
- `backend/src/test/java/com/mortisai/memory/MemoryCandidatesTest.java`
- `frontend/tests/fullstack/semantic-memory.spec.ts`

Modified:

- `.env.example`
- `README.md`
- `backend/MEMORY.md`
- `backend/README.md`
- `backend/STREAMING.md`
- `backend/src/main/java/com/mortisai/generation/ChatGenerationService.java`
- `backend/src/main/java/com/mortisai/generation/ConversationContextBuilder.java`
- `backend/src/main/java/com/mortisai/generation/GenerationStore.java`
- `backend/src/main/java/com/mortisai/generation/LlmProvider.java`
- `backend/src/main/java/com/mortisai/generation/OpenAiLlmProvider.java`
- `backend/src/main/java/com/mortisai/generation/XaiGrokLlmProvider.java`
- `backend/src/main/java/com/mortisai/memory/MemoryService.java`
- `backend/src/main/resources/application.yml`
- `backend/src/test/java/com/mortisai/BackendIT.java`
- `backend/src/test/java/com/mortisai/GenerationIT.java`
- `backend/src/test/java/com/mortisai/LegacyImportIT.java`
- `backend/src/test/java/com/mortisai/MemoryIT.java`
- `compose.yaml`
- `frontend/README.md`
- `frontend/app/features/memories/model.ts`
- `frontend/app/i18n/locales/en.json`
- `frontend/app/i18n/locales/zh-CN.json`
- `frontend/app/lib/api/memories.server.ts`
- `frontend/app/routes/character-memories.tsx`
- `frontend/tests/e2e/memories.spec.ts`
- `frontend/tests/fullstack/memories.spec.ts`
- `frontend/tests/memories.test.mjs`
- `frontend/tests/support/backend.mjs`
- `frontend/tests/support/fullstack.mjs`
- `frontend/tests/support/openai.mjs`
