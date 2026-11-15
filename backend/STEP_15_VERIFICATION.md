# Step 15 implementation and verification

Date: November 15, 2026. No commit was created; Step 16 was not started.

## Implementation and decisions

Added a persistent, character-scoped Lorebook as authored fictional data, distinct
from character personality, semantic memories and conversation summaries. V10
creates `character_lore_entries` with UUID/character FK, JSONB keywords, constrained
category/canon/mode/priority, enabled, timestamps and optimistic version checks.
Existing characters have no entries; migrations V1–V9 and existing data are intact.
Character deletion cascades lore and retains the established chat detachment rules.

CRUD and activation preview follow the existing REST/ProblemDetail conventions.
Requests have a 128 KiB pre-parse limit, bounded fields, strict scalar types,
character/entry scoping, 409 stale revisions and a 200-entry character cap.
The existing bilingual character management links to a compact list/editor with
keywords, category, canon, activation, priority, enabled, loading/error states,
draft retention and keyboard-accessible deletion confirmation.

Activation uses only the current user message: NFKC, locale-independent lowercase,
Unicode whitespace normalization, literal phrases and Latin/digit/underscore word
edges. Chinese/Japanese phrases require no whitespace. It never scans summaries,
personality, memory or other lore, and never recursively activates entries.
Enabled ALWAYS entries remain subject to every budget/ranking constraint.

Ranking is priority descending, distinct keyword-match count descending, UUID
ascending. At most five whole entries fit in a 3,000-character serialized budget;
oversized entries are skipped without truncation. Canon/Headcanon/AU labels stay
explicit; no external canon verification or conflict-resolution engine is claimed.

Lore consumes only unused history-character headroom, including the user-role
section, JSON escaping and application trust rules. It cannot evict current/recent
messages or increase the previous prompt ceiling. Memory/summary budgets, stable
personality, character state, initiative, expression and provider output-token
limits are preserved. A typed history-character count survives earlier context
enrichment; lore is the final enrichment stage. No lore text becomes a system or
developer instruction; only fixed application trust rules receive that role.

Preview shares the real matcher/ranking/budget code and shows included/excluded
entries, reasons, priorities and usage. It assumes only the supplied message;
chat may have less remaining history space. It performs no inference, embeddings
or chat persistence. Semantic lore activation is deliberately omitted end-to-end:
SEMANTIC is rejected, with no UI option, indexing placeholder or hidden paid call.

Lore retrieval occurs outside generation-start transactions and falls back to the
exact existing context on errors. Completed receipts bypass activation/provider
calls. Stop/Retry, SSE events, raw message persistence and incremental expression
rendering retain their existing behavior. Provider adapters remain unchanged.

## Files created

- `backend/LOREBOOK.md`
- `backend/src/main/java/com/mortisai/lore/Lore.java`
- `backend/src/main/java/com/mortisai/lore/LoreBodyLimit.java`
- `backend/src/main/java/com/mortisai/lore/LoreConflict.java`
- `backend/src/main/java/com/mortisai/lore/LoreContextBuilder.java`
- `backend/src/main/java/com/mortisai/lore/LoreController.java`
- `backend/src/main/java/com/mortisai/lore/LoreMatcher.java`
- `backend/src/main/java/com/mortisai/lore/LoreService.java`
- `backend/src/main/resources/db/migration/V10__add_character_lore.sql`
- `backend/src/test/java/com/mortisai/LoreIT.java`
- `backend/src/test/java/com/mortisai/LoreMigrationIT.java`
- `backend/src/test/java/com/mortisai/lore/LoreContextTest.java`
- `backend/src/test/java/com/mortisai/lore/LoreMatcherTest.java`
- `backend/src/test/java/com/mortisai/lore/LoreMvcTest.java`
- `backend/src/test/java/com/mortisai/lore/LoreServiceTest.java`
- `frontend/app/features/lore/model.ts`
- `frontend/app/lib/api/lore.server.ts`
- `frontend/app/routes/character-lore.tsx`
- `frontend/tests/e2e/lore.spec.ts`
- `frontend/tests/fullstack/lore.spec.ts`
- `frontend/tests/lore.test.mjs`
- `backend/STEP_15_VERIFICATION.md` (this report)

## Files modified

- `README.md`
- `backend/README.md`
- `backend/STREAMING.md`
- `backend/src/main/java/com/mortisai/common/exception/ApiExceptionHandler.java`
- `backend/src/main/java/com/mortisai/generation/ChatGenerationService.java`
- `backend/src/main/java/com/mortisai/generation/ConversationContextBuilder.java`
- `backend/src/test/java/com/mortisai/BackendIT.java`
- `backend/src/test/java/com/mortisai/CharacterStateIT.java`
- `backend/src/test/java/com/mortisai/ConversationSummaryIT.java`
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

Existing integration cleanup statements explicitly include the new FK table,
which PostgreSQL requires even when a referencing table is empty. These changes
do not alter production data or reset the development database.

## Verification scope

Backend coverage includes CRUD/validation/scoping, Unicode and English boundaries,
Chinese/Japanese, ALWAYS/disabled eligibility, deterministic ranking/tie-breaks,
count/serialized budgets, oversized entries, deduplication, canon labels, lower-trust
injection, history headroom, context preservation, cancellation and missing-lore
fallback. MVC tests reject unsupported SEMANTIC/enum values, oversized bodies and
coerced scalar types. PostgreSQL tests cover V9→V10, persisted keywords/defaults,
optimistic concurrent writers, deletion/isolation and unaffected replay/persistence.

Frontend unit coverage validates form/DTO/preview contracts and translation parity.
Browser workflows cover full CRUD, enable/disable, preview, English/Chinese controls,
keyboard confirmation/Escape/focus, inert malicious strings, loading/errors and stale
draft retention. Existing browser regressions cover chat, expression and Stop/Retry.

Both fake-provider suites inspect actual request payloads through Spring Boot and
PostgreSQL. They verify keyword/ALWAYS activation, oversized budget exclusion,
character isolation, distinct canon/AU labels, no recursive/prior-turn activation,
preview persistence boundaries, receipt replay and unchanged embedding-call counts.
They also run all existing state, summary, expression, streaming and memory workflows.

Earlier browser attempts found test assumptions about wrapped select/textarea
labels, validation wording and an English region locator after switching to Chinese.
The tests now use accessible roles and translated regions. ESLint also prompted
moving editor success-state adjustment out of an effect while keeping DOM focus/
dialog synchronization in the effect. TypeScript caught dynamic translation-key
unions; selectors now construct typed labels before mapping. Final results below
are final-run counts, not a claim that every intermediate command passed.

## Security, limitations and follow-up

Lore is escaped React text and lower-trust JSON context, with no executable HTML,
links, model-controlled components or directives. Fixed application rules protect
personality and user boundaries, but live model prompt adherence is probabilistic.
Debug diagnostics contain counts/usage, not names, keywords or private content.
Enabled activated data may be sent to the selected provider; provider retention
policies apply. There is no new multi-user authentication/ownership framework;
isolation follows existing character/conversation IDs in the loopback prototype.

Current-message-only activation misses paraphrases and implicit prior-turn
references. The 200-entry capacity has no pagination, and long entries can be
permanently excluded by budget. A full recent-history allowance can exclude even
ALWAYS entries. Preview assumes no other recent history; it cannot guarantee the
same selection in a populated chat. Deleted/disabled lore is absent from subsequent
selections, but already constructed in-flight prompts can retain prior snapshots.
Conflicting canon labels may still be interpreted inconsistently by a model.

Live-provider qualitative verification was not performed (0 real paid requests).
Recommended next steps are funded OpenAI/Grok checks of lore consistency, boundary
adherence and conflicting canon labels, plus prompt-injection evaluation. Semantic
activation remains a future opt-in feature requiring separate lore embeddings,
namespace/invalidation controls and full failure/fallback tests. Review V10 before
applying it to non-test data. No development database was migrated by verification.

## Final automated results

| Suite | Passed | Failed | Errors | Skipped | Blocked |
| --- | ---: | ---: | ---: | ---: | ---: |
| Backend unit/MVC/provider | 167 | 0 | 0 | 0 | 0 |
| PostgreSQL integration | 73 | 0 | 0 | 0 | 0 |
| Frontend unit | 89 | 0 | 0 | 0 | 0 |
| Chromium browser regressions | 74 | 0 | 0 | 0 | 0 |
| Fake OpenAI full-stack | 15 | 0 | 0 | 0 | 0 |
| Fake Grok full-stack | 15 | 0 | 0 | 0 | 0 |
| **Total** | **433** | **0** | **0** | **0** | **0** |

Backend compilation/package, frontend TypeScript, ESLint (zero warnings), Prettier,
translation parity, production build and `git diff --check` passed. Counts describe
final completed runs; intermediate test-locator/static-check corrections are
recorded above. Live-provider cases were not executed and are not counted as
skipped automated tests.

Commands (existing JDK 25.0.5, Node 24.22.2, pnpm 10.13.1):

```sh
cd backend
./mvnw verify -Pintegration
cd ../frontend
pnpm test
pnpm typecheck
pnpm lint
pnpm format:check
pnpm i18n:check
pnpm build
pnpm test:e2e
pnpm test:e2e:fullstack
pnpm test:e2e:xai
```

Browser and fake-provider suites ran sequentially to avoid shared build output
interference. Docker, local test servers and JVM instrumentation used escalated
execution; no checks remained blocked. No real API keys or development database
credentials were used by the fake-provider suites. No source changes were committed.

READY FOR STEP 16
