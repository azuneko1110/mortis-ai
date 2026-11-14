# Step 7: frontend/backend integration

The local development stack is React Router v7 (React/TypeScript/Tailwind v4),
Java 25 LTS / Spring Boot 4.1.2, and PostgreSQL 17. No backend schema, dependency
versions, Flyway migrations, authentication, CORS, or AI endpoints changed.

## Request flow

```text
Browser -> React Router loaders/actions -> server-only native fetch client
        -> Spring Boot REST API -> PostgreSQL
```

- `app/routes/app-layout.tsx` loads characters and conversations. `home.tsx`
  loads the selected conversation's messages; selection is a UUID query parameter.
  Detail/edit loaders retrieve a character directly, including safe missing states.
- `app/routes/mutations.ts` accepts a finite union of operations and delegates to
  feature API modules. Business validation, IDs, timestamps, transactions, sorting,
  character detachment, and conversation deletion cascades remain backend-owned.
- `app/lib/api/client.server.ts` handles JSON, 204, HTTP status, ProblemDetail
  field names, network errors, a 10-second timeout, and caller cancellation.
  Internal error details never become UI copy. Runtime response adapters reject
  malformed shapes and convert backend USER/ASSISTANT to lowercase frontend roles.
- Character/conversation CRUD uses `useFetcher` and framework revalidation.
  Message pipelines use a same-origin resource-action fetch so navigating between
  chats or into the library does not cancel the originating pipeline. They call
  React Router revalidation after successful saves. Backend URLs are never sent
  to the browser; `BACKEND_API_URL` is read only by the server client.
- Loader data is authoritative. Feature providers share that data and ephemeral
  request/error state; no second persistent frontend store is maintained.

## Local startup

Follow the [root README](../README.md) to start Compose PostgreSQL, export root
`.env` into the backend shell, and run `./mvnw spring-boot:run` with JDK 25.
In a separate shell, from `frontend/`, run `pnpm dev` with Node 24/pnpm 10.13.1.
The default backend URL is `http://127.0.0.1:8080`. To override it, copy frontend
`.env.example` to `.env` for Vite development. For a production build server,
export `BACKEND_API_URL` before `pnpm start`. Never put it under a `VITE_` key or
put database credentials in frontend environment files. Both apps run independently
and the browser uses only its own origin, so backend CORS is unnecessary.

## Persistence and request lifecycle

Creating or editing characters waits for confirmed saves. Failed forms retain
values, report translated errors, and allow retry. Delete dialogs remain open on
failure. New-chat creation is guarded through its save and navigation lifecycle.
The backend response supplies all persisted IDs and timestamps. Sidebar recency
and chronological messages follow backend ordering. Character deletion leaves
existing histories intact with generic presentation after loader revalidation.

Message flow: save USER, revalidate, wait one second for the unchanged mock,
save ASSISTANT to the original captured ID, then revalidate. A per-conversation
controller prevents duplicates and allows separate conversations to progress.
Deleting a conversation cancels its pending pipeline. Ordinary route selection
does not. Only backend-confirmed messages appear in history. Failed USER saves
retain the draft (and reuse a newly created welcome conversation on retry).
Failed ASSISTANT saves show an error and leave the saved USER intact; there is no
automatic mutation retry that might duplicate a write.

Drafts and pending replies are memory-only. Refresh/closing the page cancels an
unfinished mock; persisted USER messages remain, and loading history never
regenerates replies. If a server commits but its response is lost, the current
API cannot guarantee exactly-once writes across a manual retry. Backend idempotency
keys are a future enhancement. Safe reads can be retried with the displayed Retry
control. The application never falls back to browser histories on API failure.

English/Simplified Chinese error, loading, and progress strings have matching
translation keys. Native keyboard dialogs, focus restoration, responsive layout,
plain-text messages, IME handling, and input resizing remain in place.

## LocalStorage and Step 7.1

Active persistence no longer imports or calls the legacy storage services.
Neither `mortis-ai:characters:v1` nor `mortis-ai:conversations:v1` is read, written,
removed, or merged at startup. The unrelated `mortis-ai.ui-language` preference
continues to work. Original data and pure validators/tests remain available.

An explicit import is deferred: the REST API has no transactional import endpoint,
idempotency receipt, or way to preserve legacy timestamps. A client-only loop
would risk partial writes and duplicates on interrupted retries.

Proposed Step 7.1 plan (not implemented):

1. User explicitly selects import and confirms a preview; validate both version-1
   snapshots, uniqueness, lengths, dates, role values, and referential integrity.
2. Submit a snapshot with a stable import ID/hash to an idempotent backend import
   operation. Persist the receipt and old-to-new UUID mappings transactionally.
3. Import characters, then conversations with mapped nullable character references,
   then messages in original order with an explicit timestamp policy. Never infer
   order from UUIDs. Report rejected items and any partial failure with retry scope.
4. Return verified counts/mappings, record completion, and require confirmation
   before offering any removal of the originals. Keep original data on failure.
   Do not add bidirectional synchronization.

## Verification

From `frontend/`:

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm i18n:check
pnpm format:check
pnpm build
pnpm test:e2e
pnpm test:e2e:fullstack
```

Node tests exercise the real native-fetch client/response adapters, including
serialization, 204, ProblemDetail, unexpected responses, network failure, timeout,
and cancellation. Legacy validation tests stay in place for import planning.
Isolated browser tests run through the real production BFF with an in-memory HTTP
fixture on 4199. Its reset/fault controls exist only in test support code. They
cover CRUD, refresh, ordering/isolation, failures, retained drafts, duplicate sends,
navigation during USER persistence and pending replies, Chinese, keyboard, and
mobile behavior. They never connect to a database.

The full-stack command requires Docker and JDK 25 on PATH/JAVA_HOME. It packages
Spring Boot, owns a disposable PostgreSQL 17 container on a randomly assigned loopback port, starts the API on
8089 and production frontend on 4174, and runs the character/edit/chat/refresh/
rename/switch/detach/delete workflow. It checks uppercase stored roles, ordering,
cascade behavior, no direct browser-backend requests, and no browser errors.
The fixture never reads development `.env`, uses generated test credentials, and
removes its container after exit. A forced OS kill may require removing only the
leftover `mortis-e2e-*` container. It refuses occupied ports rather than reusing
another server. Existing development data is never reset or deleted.

From `backend/`, run `./mvnw -B -ntp clean verify -Pintegration`. The existing
Testcontainers suite independently verifies Flyway, Hibernate validation, HTTP
contracts, PostgreSQL transactions, FK detachment/cascades, and concurrent writes.
Frontend CI runs the isolated browser suite; backend CI runs PostgreSQL integration.
The additional full-stack command is opt-in and has no public deployment setup.

## Scope and next steps

This remains an unauthenticated loopback-only development application. Client-saved
assistant messages are untrusted mock data. No real LLM, streaming, model selection,
accounts, memory, voice, cloud deployment, or automatic Step 8 work is included.
Implement confirmed legacy import in Step 7.1 if needed; Step 8 can replace the
client mock pipeline with backend-owned assistant generation and its trust boundary.

## Step 7 acceptance record — 2026-11-14

| Check                                                   | Result                                                       |
| ------------------------------------------------------- | ------------------------------------------------------------ |
| Frontend type generation + strict TypeScript            | Passed                                                       |
| ESLint (zero warnings) + Prettier                       | Passed                                                       |
| Node unit tests                                         | 39 passed (16 API/adapter tests, 23 existing tests retained) |
| English/Simplified Chinese parity                       | Passed                                                       |
| Production build                                        | Passed in both Playwright configurations                     |
| Isolated Chromium UI/BFF regression suite               | 44 passed                                                    |
| Real Chromium → BFF → Spring Boot → PostgreSQL workflow | 1 passed                                                     |
| Maven `clean verify -Pintegration`                      | 29 service/MVC + 7 PostgreSQL tests passed; none skipped     |
| Runtime                                                 | Java 25.0.5 / Maven 3.9.11; Spring Boot remains 4.1.2        |
| Git diff whitespace checks                              | Passed                                                       |

The full-stack workflow confirms create/edit/start chat, USER then mock ASSISTANT
persistence, refresh, rename, independent histories, character detachment with
messages retained, and conversation deletion. Browser error and direct backend
request collections were empty. Client bundles contain no `BACKEND_API_URL`,
backend loopback address, or database credential configuration. Disposable test
containers were removed; the existing Compose PostgreSQL remained healthy.
Dependencies, lockfile, backend source/schema, and Compose configuration are
unchanged. No application changes were committed. Manual assistive-technology,
physical IME, and cross-browser acceptance were not executed; automated keyboard,
mobile Chromium, and English/Chinese regression checks passed. Existing upstream
Vite deprecation and Maven/JVM warnings remain non-blocking.

Status: **READY FOR STEP 8** within this local development scope. Legacy import
remains explicitly deferred to Step 7.1; no Step 8 implementation was started.

### Changed-file inventory

Created:

```text
frontend/.env.example
frontend/INTEGRATION.md
frontend/app/components/common/ApiFeedback.tsx
frontend/app/lib/api/characters.server.ts
frontend/app/lib/api/client.server.ts
frontend/app/lib/api/conversations.server.ts
frontend/app/lib/api/messages.server.ts
frontend/app/lib/api/models.ts
frontend/app/lib/api/mutation.client.ts
frontend/app/lib/api/types.ts
frontend/app/lib/api/useActionMutation.ts
frontend/app/routes/mutations.ts
frontend/playwright.fullstack.config.ts
frontend/tests/api-client.test.mjs
frontend/tests/e2e/api-errors.spec.ts
frontend/tests/fullstack/integration.spec.ts
frontend/tests/support/backend.mjs
frontend/tests/support/fullstack.mjs
```

Modified:

```text
README.md
backend/README.md
frontend/README.md
frontend/app/components/layout/AppSidebar.tsx
frontend/app/features/characters/CharacterProvider.tsx
frontend/app/features/characters/components/CharacterForm.tsx
frontend/app/features/characters/components/DeleteCharacterDialog.tsx
frontend/app/features/characters/components/StartCharacterChat.tsx
frontend/app/features/characters/hooks/useCharacterManager.ts
frontend/app/features/chat/ChatPanel.tsx
frontend/app/features/chat/components/ChatInput.tsx
frontend/app/features/chat/hooks/useChat.ts
frontend/app/features/conversations/ConversationProvider.tsx
frontend/app/features/conversations/components/ConversationList.tsx
frontend/app/features/conversations/hooks/useConversationManager.ts
frontend/app/i18n/locales/en.json
frontend/app/i18n/locales/zh-CN.json
frontend/app/routes.ts
frontend/app/routes/app-layout.tsx
frontend/app/routes/characters-detail.tsx
frontend/app/routes/characters-edit.tsx
frontend/app/routes/characters-new.tsx
frontend/app/routes/characters.tsx
frontend/app/routes/home.tsx
frontend/package.json
frontend/playwright.config.ts
frontend/tests/e2e/characters.spec.ts
frontend/tests/e2e/chat.spec.ts
frontend/tests/e2e/conversations.spec.ts
frontend/tests/e2e/fixtures.ts
```
