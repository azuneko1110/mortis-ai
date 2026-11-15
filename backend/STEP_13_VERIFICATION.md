# Step 13 implementation and verification

Date: November 15, 2026. No commit was created and Step 14 was not started.

## Implementation and architecture

Step 12 is present and working. Step 13 uses recent messages, existing rolling
summaries, semantic memory and relationship/emotional context. Initiative is a
character-scoped enum in the existing entity/CRUD DTOs, with no new endpoint,
worker, scheduler, model, dependency upgrade or inference decision call.

V8 adds `characters.initiative` with a database check for LOW/MEDIUM/HIGH.
Previously persisted characters receive LOW. New API/entity characters default
to MEDIUM. Legacy imports and SQL writers omitting the column receive LOW.
Omitted/null initiative on PUT preserves the saved value for existing clients.
V1–V7 remain unchanged; local development data was not migrated by this work.
Only disposable test databases were used for migration verification.

LOW focuses on the current message; MEDIUM occasionally continues relevant topics
or adds observations/follow-ups; HIGH contributes more readily. The application
prompt contains one bounded initiative block. Stable personality stays
authoritative, and the current user's topic/question boundaries override
initiative. Existing authored text, history, independent memory/summary budgets,
provider adapters, receipts and SSE events are preserved. No level forces length
or a question. Recent replies guide repetition avoidance without counters or
randomness. No new user-visible history records are added.

The native selector uses the existing Lavender editor styling, English/Chinese
labels, explanatory options, a linked accessible description, disabled loading/
saving state and the existing translated error feedback. Backend storage remains
the source of truth.

OpenAI and Grok share context construction. Their fake-provider suites inspect
actual HTTP request payloads for all three levels and confirm one chat call per
turn. Existing regressions exercise Stop, Retry, receipts, CRUD, memory, state
and summaries. No live API requests were made. Extra prompt tokens can slightly
increase the existing chat request's cost; initiative adds no inference,
embedding or summary requests.

## Changed files

Created:

- `backend/CHARACTER_INITIATIVE.md`
- `backend/src/main/java/com/mortisai/character/InitiativeLevel.java`
- `backend/src/main/java/com/mortisai/generation/InitiativeGuidance.java`
- `backend/src/main/resources/db/migration/V8__add_character_initiative.sql`
- `backend/src/test/java/com/mortisai/InitiativeIT.java`
- `backend/src/test/java/com/mortisai/InitiativeMigrationIT.java`
- `backend/src/test/java/com/mortisai/generation/InitiativeGuidanceTest.java`
- `frontend/tests/e2e/initiative.spec.ts`
- `frontend/tests/fullstack/initiative.spec.ts`
- `backend/STEP_13_VERIFICATION.md` (this report)

Modified:

- `backend/README.md`
- `backend/src/main/java/com/mortisai/character/Character.java`
- `backend/src/main/java/com/mortisai/character/CharacterService.java`
- `backend/src/main/java/com/mortisai/character/dto/CharacterRequest.java`
- `backend/src/main/java/com/mortisai/character/dto/CharacterResponse.java`
- `backend/src/main/java/com/mortisai/generation/ConversationContextBuilder.java`
- `backend/src/test/java/com/mortisai/ApiValidationTest.java`
- `backend/src/test/java/com/mortisai/character/CharacterServiceTest.java`
- `frontend/README.md`
- `frontend/app/features/characters/components/CharacterForm.tsx`
- `frontend/app/features/characters/state/characterState.ts`
- `frontend/app/features/characters/types/character.ts`
- `frontend/app/i18n/locales/en.json`
- `frontend/app/i18n/locales/zh-CN.json`
- `frontend/app/lib/api/characters.server.ts`
- `frontend/app/lib/api/models.ts`
- `frontend/tests/api-client.test.mjs`
- `frontend/tests/e2e/characters.spec.ts`
- `frontend/tests/support/backend.mjs`

## Verification scope and follow-up

The final backend run passed compilation, packaging, 104 unit/MVC/provider tests
and 65 PostgreSQL integration tests, with zero failures, errors or skips.
The frontend unit suite passed 68 tests with zero failures or skips. TypeScript,
ESLint (zero warnings), Prettier, translation parity and production build passed.
The final browser and provider run totals are recorded below.

An earlier sandboxed attempt could not initialize Mockito/JVM instrumentation;
verification succeeded with escalated execution. Enum coercion discovered by MVC
tests was corrected with explicit enum parsing. Existing keyboard navigation
expectations were updated for the added control; the new browser test was made
portable across native popup behavior and now waits for edit navigation before
reload. One initial PostgreSQL run had an extraction-source failure in the existing
`SemanticMemoryIT.paidExtractionRequiresModeAndNewCompletedTurnsAndCheckpointsSurviveFailures`.
Its targeted rerun passed 7/7 and the subsequent complete final backend run passed
65/65 integration tests without changing semantic-memory code. This transient
failure remains worth watching independently of initiative.

Live-provider qualitative verification: **not performed (0 requests)**. No claims
about deterministic model personality behavior follow from prompt assertions.

Known limitations: models can ignore guidance; repetition and rejected-topic
protection depend on the bounded history/memory/summary context. There is no new
persistent boundary ledger or deterministic cooldown. No authentication or
multi-user ownership was added. Native select popup key handling is OS-specific;
automation verifies keyboard focus order, labeling, native selection and saved
values. Existing toolchain warnings about Vite envFile and Node color settings
remain unrelated to this feature.

Recommended next steps: evaluate reserved and outgoing personalities at all three
levels with live OpenAI and Grok, including explicit rejected topics, concise
answer requests and repeated memory opportunities. Monitor the transient existing
semantic-memory integration failure. Review this change before applying V8 to a
non-test database. Do not start Step 14 automatically.

## Final automated results

| Verification | Passed | Failed/errors | Skipped | Blocked |
| --- | ---: | ---: | ---: | ---: |
| Backend unit/MVC/provider tests | 104 | 0 | 0 | 0 |
| PostgreSQL integration tests | 65 | 0 | 0 | 0 |
| Frontend unit tests | 68 | 0 | 0 | 0 |
| Chromium browser regressions | 70 | 0 | 0 | 0 |
| Fake OpenAI full-stack tests | 11 | 0 | 0 | 0 |
| Fake Grok full-stack tests | 11 | 0 | 0 | 0 |
| **Total** | **329** | **0** | **0** | **0** |

Additional checks: backend compilation/package, frontend TypeScript, ESLint,
Prettier, translation parity, production build and `git diff --check` all passed.
Counts above describe final runs; initial failures and their resolution are
recorded in the verification notes. Real-provider qualitative cases were not
executed and are not counted as automated skipped tests.

Commands used (JDK 25.0.5, Node 24.22.2, pnpm 10.13.1):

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

Fake-provider suites were run sequentially with local HTTP fixtures and disposable
pgvector/PostgreSQL 17 containers. No production database, provider keys or `.env`
contents were used for verification. No changes were committed.

READY WITH MINOR ISSUES
