# Step 14 implementation and verification

Date: November 15, 2026. No changes committed; Step 15 was not started.

## Implementation and architecture

Expression preferences are part of the existing character row and CRUD API:
`expressionStyle` (DIALOGUE/ROLEPLAY/LIGHT_NOVEL), `responseLength`
(SHORT/MEDIUM/DETAILED) and `internalMonologueEnabled` (boolean).
V9 defaults both existing/new characters to DIALOGUE/MEDIUM/false without changing
personality, initiative, metadata or messages. Omitted/null fields on PUT preserve
saved preferences; explicit false turns monologue off. Existing SQL writers and
legacy imports inherit the same defaults. Migrations V1–V8 remain unchanged.

One compact guidance block reuses the ordinary provider request, preserves
personality and user-boundary precedence, relationship/emotion and initiative,
and leaves historical-context budgets and output-token controls unchanged.
Fictional monologue is authored visible narrative, never provider private reasoning.
No new provider, inference call, scheduler, dependency upgrade or background task
is introduced. Character-ID isolation follows existing conversation references;
this local prototype has no multi-user authentication/ownership system.

Assistant text can opt into a versioned marker and four allowlisted flat segment
tags. Unmarked historical text stays literal. The incremental scanner processes
new deltas with bounded marker/tag lookahead and a bounded active body. It supports
Unicode and arbitrary chunk splits, displays provisional active text, and degrades
broken/nested/oversized syntax to literal text without discarding visible content.
Static React elements/classes render escaped text; model HTML, URLs, handlers and
component-like strings remain inert. Native text selection/copy is preserved.

Raw text, not rendered HTML, remains the authoritative message representation.
Completed and streamed messages use the same parser. Settings changes do not
reinterpret tagged history. Parser state belongs to each generation; Stop, Retry,
SSE events, provider errors and receipt persistence keep their existing behavior.
The bilingual Lavender editor adds native style/length selects and an explicit
fictional-monologue checkbox with keyboard navigation and loading/error handling.

## Files

Created:

- `backend/CHARACTER_EXPRESSION.md`
- `backend/src/main/java/com/mortisai/character/ExpressionStyle.java`
- `backend/src/main/java/com/mortisai/character/ResponseLength.java`
- `backend/src/main/java/com/mortisai/generation/ExpressionGuidance.java`
- `backend/src/main/resources/db/migration/V9__add_character_expression.sql`
- `backend/src/test/java/com/mortisai/ExpressionIT.java`
- `backend/src/test/java/com/mortisai/ExpressionMigrationIT.java`
- `backend/src/test/java/com/mortisai/generation/ExpressionGuidanceTest.java`
- `frontend/app/features/chat/expression/ExpressionRenderer.tsx`
- `frontend/app/features/chat/expression/parser.ts`
- `frontend/tests/e2e/expression.spec.ts`
- `frontend/tests/expression.test.mjs`
- `frontend/tests/fullstack/expression.spec.ts`
- `backend/STEP_14_VERIFICATION.md` (this report)

Modified:

- `backend/README.md`
- `backend/STREAMING.md`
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
- `frontend/app/features/chat/ChatPanel.tsx`
- `frontend/app/features/chat/components/ChatMessage.tsx`
- `frontend/app/features/chat/components/ChatMessageList.tsx`
- `frontend/app/features/chat/hooks/useChat.ts`
- `frontend/app/features/conversations/hooks/useConversationManager.ts`
- `frontend/app/i18n/locales/en.json`
- `frontend/app/i18n/locales/zh-CN.json`
- `frontend/app/lib/api/characters.server.ts`
- `frontend/app/lib/api/models.ts`
- `frontend/tests/api-client.test.mjs`
- `frontend/tests/e2e/characters.spec.ts`
- `frontend/tests/e2e/initiative.spec.ts`
- `frontend/tests/support/backend.mjs`
- `frontend/tests/support/openai.mjs`

## Verification scope and limitations

Backend tests cover all 18 expression preference combinations, invalid API values,
defaults, old-client omissions, isolation, unchanged context/history, migration,
persistence/deletion, raw completed replay and cancelled-output exclusion.
Frontend tests cover every split position, partial/nested/unknown/broken tags,
Unicode/surrogate pairs, oversized segments, inert output and plain-text fallback.
Browser checks cover the editor, English/Chinese labels, keyboard focus, errors,
pending saves, four segment types, mobile layout, legacy literal tags and selection.

Fake OpenAI/Grok workflows use seven-character chunks, inject fake private-reasoning
markers to verify exclusion, inspect actual request payloads, and test streaming,
refresh, settings changes, completed receipt replay, Stop and Retry. These use local
HTTP fixtures and disposable pgvector/PostgreSQL 17 databases, with no real paid
provider calls or `.env` credentials. Optional capabilities are exercised through
fixtures; their production enablement is not assumed.

Known limitations: live model format/style compliance and qualitative roleplay
quality have not been verified. OFF is a generation instruction, not a retrospective
filter of old fictional thoughts. Malformed previews can become literal at finalization;
oversized segments preserve their syntax as plain text. Caller-held visible output
scales with output size, bounded in live chat by the existing 16,000-character
transport limit. In-band syntax requires the exact version marker; literal text
beginning with that marker opts into parsing. Raw tags remain part of historical
memory/summary evidence. Richer output and extra instruction tokens can increase
the cost of the existing request despite adding no provider requests.

Recommended follow-up: compare reserved/outgoing personalities with real funded
OpenAI/Grok across styles, lengths and monologue settings; separately assess concise
requests, dialogue-only requests, scene boundaries and format adherence. Review V9
before applying it to non-test data. Existing development data was not migrated by
these tests. See [CHARACTER_EXPRESSION.md](CHARACTER_EXPRESSION.md) for the format,
parser policy, API, hierarchy and security details.

## Final automated verification

| Suite | Passed | Failed | Errors | Skipped | Blocked |
| --- | ---: | ---: | ---: | ---: | ---: |
| Backend unit/MVC/provider | 129 | 0 | 0 | 0 | 0 |
| PostgreSQL integration | 68 | 0 | 0 | 0 | 0 |
| Frontend unit | 85 | 0 | 0 | 0 | 0 |
| Chromium browser regressions | 72 | 0 | 0 | 0 | 0 |
| Fake OpenAI full-stack | 13 | 0 | 0 | 0 | 0 |
| Fake Grok full-stack | 13 | 0 | 0 | 0 | 0 |
| **Total** | **380** | **0** | **0** | **0** | **0** |

Backend compilation/packaging, TypeScript, ESLint (zero warnings), Prettier,
translation parity, frontend production build and `git diff --check` passed.
All suites passed on their first Step 14 verification run. No retries or excluded
tests were needed. Browser and both provider suites ran sequentially to avoid
shared frontend build output interference.

Environment: JDK 25.0.5, Node 24.22.2 and pnpm 10.13.1; existing Spring Boot,
PostgreSQL, provider and frontend dependency versions retained. Backend/browser
execution used escalated access for Docker, local servers and JVM instrumentation.
No verification remained blocked. Existing Vite envFile/Node color/JVM instrumentation
warnings did not fail checks and were not addressed with unrelated upgrades.

Commands:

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

Live-provider qualitative verification: **not performed, 0 requests**. These cases
are outside the automated suite and are not counted as skipped automated tests.
Simulated successes establish application behavior, not deterministic personality,
format adherence, live account/model access or real-provider roleplay quality.

READY FOR STEP 15
