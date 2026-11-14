# Step 8: OpenAI generation and SSE streaming

## Local setup

Use Java 25 LTS, Spring Boot 4.1.2, PostgreSQL 17, Node 24, and the existing pnpm
version. No SDK dependency or framework migration is required.

1. Keep the existing database configuration in root `.env`. Add `OPENAI_API_KEY`
   there, never in `frontend/.env`, source files, or a committed file.
2. Export the trusted root environment, start PostgreSQL, and restart Spring Boot:

   ```sh
   set -a
   . ./.env
   set +a
   docker compose up -d --wait postgres
   cd backend
   ./mvnw spring-boot:run
   ```

3. In another terminal, run `pnpm dev` from `frontend/`. The BFF uses the existing
   server-only `BACKEND_API_URL` configuration.

OpenAI API usage may incur charges. A ChatGPT subscription does not configure the
backend's API credentials. Missing credentials cause a translated configuration
error only when sending a message; character/conversation CRUD, history, and
legacy import remain usable.

| Backend variable            | Default        | Bounds / purpose                                  |
| --------------------------- | -------------- | ------------------------------------------------- |
| `OPENAI_API_KEY`            | Empty          | Backend-only bearer credential                    |
| `OPENAI_MODEL`              | `gpt-4.1-mini` | Configurable model, no model selector UI          |
| `OPENAI_TIMEOUT_SECONDS`    | 60             | Clamped to 5–180 seconds                          |
| `OPENAI_HISTORY_LIMIT`      | 20             | Clamped to 1–100 messages, including current USER |
| `OPENAI_CONTEXT_CHARACTERS` | 32000          | Clamped to 16000–64000 history characters         |
| `OPENAI_MAX_OUTPUT_TOKENS`  | 1024           | Clamped to 64–4096 tokens                         |

Character guidance adds at most the existing character field limits to the history
budget. User content is limited to 16,000 characters. Generated text is also capped
at 16,000 characters to fit the existing message schema. Output-token exhaustion,
refusals, invalid output, and interrupted streams do not create completed messages.

`OPENAI_BASE_URL` normally stays unset and defaults to `https://api.openai.com/v1`.
A loopback HTTP override exists for deterministic tests. Other hosts, redirects,
userinfo, query strings, and fragments are rejected to avoid forwarding credentials
to arbitrary services. This is one OpenAI provider, not a provider plugin registry.

References checked during implementation:
[Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create),
[streaming guide](https://developers.openai.com/api/docs/guides/streaming-responses),
[GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini).
The implementation uses the documented REST API over Java's native HttpClient,
without guessed SDK methods, automatic retries, tools, or model-specific pricing.

## Architecture

```text
Browser fetch POST /resources/generate
  -> React Router streaming action (server only)
  -> Spring MVC POST /api/v1/conversations/{id}/generate
  -> OpenAiLlmProvider POST /v1/responses (stream:true, store:false)
  -> domain SSE events -> byte-stream BFF relay -> incremental chat bubble
```

`LlmProvider` isolates provider behavior. `OpenAiLlmProvider` encodes requests and
parses provider SSE. `ConversationContextBuilder` builds bounded context from
PostgreSQL data. `ChatGenerationService` coordinates streams, bounded workers,
heartbeats, deadlines, disconnects, and cancellation. `GenerationStore` owns short
transactions for user persistence, generation state, and completed assistant saves.
No database transaction spans the external provider call.

There are four streaming workers and no waiting queue. Busy requests fail before
saving another user message. A single scheduled executor manages deadlines and
one-second SSE heartbeats. Streams release their HTTP body, cancellation hooks,
worker, timer tasks, and active-session entry after termination.

## Request and SSE contract

Generation accepts only `{ "requestId": "UUID", "content": "user text" }`.
The backend assigns roles, loads the conversation/character, and generates IDs.
Browser-supplied roles or character instructions are not accepted.
The BFF accepts the additional `conversationId` only to construct the backend URL.

Every SSE event uses `event: <name>` and JSON `data: ...`, ending with a blank line.
Events include `conversationId` and `requestId`:

| Event       | Additional fields                                                 | Meaning                                                   |
| ----------- | ----------------------------------------------------------------- | --------------------------------------------------------- |
| `started`   | `userMessageId`, `userMessage`                                    | USER committed; DTO includes ID, role, content, timestamp |
| `delta`     | `text`                                                            | Temporary text fragment, never a persisted message        |
| `completed` | `assistantMessageId`, `assistantMessage`                          | ASSISTANT committed; full saved DTO reconciles the UI     |
| `error`     | `code`, safe `message`, `userPersisted`, nullable `userMessageId` | Stream failed; no incomplete assistant is saved           |

The normal order is started, zero or more deltas, then exactly one terminal event.
Configuration/validation/missing-resource/busy failures before streaming use safe
ProblemDetail HTTP responses. No raw provider response or exception is relayed.
SSE comments are heartbeats and have no application state meaning.

Provider `response.output_text.delta` becomes a domain delta. Only an explicit
`response.completed` with completed status and nonblank text permits persistence.
`response.incomplete`, failed/refusal events, malformed data, and EOF without a
terminal event fail the turn. Provider JSON is isolated from the browser protocol.

Both parsers handle multiline data, CR/LF/CRLF, comments, split frames, and split
UTF-8 characters. Frame buffers are bounded to 256,000 characters. The BFF forwards
bytes incrementally with no-cache/no-transform and buffering-disabled headers;
it never reads the whole successful stream into memory. There is no EventSource
reconnect or automatic retry of a POST.

## Prompt and history behavior

Application constraints occupy a system message. Character-authored name,
description, personality, and system prompt occupy a separate developer message
that is explicitly subordinate to those constraints. Character data comes from
PostgreSQL, never the browser request. Generic or deleted-character conversations
receive a warm, helpful default persona.

The backend loads only the latest configured number of messages for this
conversation, including the just-saved USER once. It preserves chronological
order and USER/ASSISTANT roles, dropping whole oldest messages when the character
budget is reached. No unrelated conversation, credentials, tools, embeddings,
summaries, or unlimited history are sent. Prompts are guidance, not an authorization
boundary; API credentials are never part of model input.

## Persistence, retry, and cancellation

Flyway V3 adds `chat_generations` with a request UUID primary key, message links,
status, and a unique partial index for a running generation per conversation.
V1/V2 and existing records are unchanged. Conversation deletion cascades generation
records and messages; character detachment continues to use existing database rules.

A short transaction locks the conversation, saves USER once, records the request,
and captures context. Completion locks it again, checks that the request still
owns the latest turn, saves ASSISTANT, and marks the request completed atomically.
A retry with the same request UUID/content reuses USER; a completed request returns
the same saved assistant without another provider call. Changing content with an
old request ID, or retrying after newer messages, is rejected. Different request
IDs cannot generate concurrently for the same conversation.

The composer retains its draft until a started acknowledgment. If the stream fails
before that acknowledgment, resending the same draft uses the same in-memory
request UUID, resolving ambiguous user persistence safely. After USER is confirmed,
Retry response reuses that request/USER. There are no uncontrolled retries.
Retry controls are session-local; refreshing does not reconstruct them or restart
an unfinished generation automatically. History remains accessible.

Stop aborts browser fetch, clears partial text, and makes best-effort cancellation
requests through the BFF to DELETE `/api/v1/conversations/{id}/generations/{requestId}`.
The backend closes/cancels upstream transport and marks the unfinished generation
cancelled. The BFF also attempts cancellation on downstream disconnect. Provider
billing/cancellation is not guaranteed merely because browser fetch was aborted.
If completion committed before Stop acquired the cancellation guard, that completed
message remains valid and can appear on revalidation. Partial text is never saved.

Ordinary SPA navigation keeps a stream bound to its original conversation. Refresh,
closing the page, or provider unmount attempts cancellation; heartbeats detect
closed transports. A backend restart marks orphaned running records failed. There
is no durable background job, automatic regeneration, queue, or recovery across
multiple backend replicas. This coordination targets one local backend instance.

## Errors, accessibility, and limitations

Safe codes distinguish configuration, authentication, quota/billing exhaustion,
model availability, project permissions, invalid provider requests, provider outages,
rate limiting, network,
timeout, unavailable backend/provider, validation, not found, busy/stale turns,
interrupted streams, refusal, output limits, cancellation, and unexpected failures.
All display copy has English/Simplified Chinese translations. Saved users remain
visible when generation fails. The browser never persists an assistant message.

The existing layout, plain-text bubbles, timestamps, IME/Enter/Shift+Enter, textarea
resizing, and near-bottom scrolling remain. Partial output has a separate generating
label, no fake saved timestamp, and muted live announcements; completed messages
are reconciled by backend IDs. Stop/Retry are named keyboard-accessible controls.

The application has no authentication, accounts, quotas, or billing protection.
Keep it on loopback. Existing low-level message/import APIs retain their historical
local prototype contracts, including assistant-role data; they are not a production
trust boundary. Real assistant generation is backend-owned and accepts no role.
Do not expose this development API publicly. Private conversations are not logged
by the provider adapter. `store:false` does not make a broader provider retention
promise. No tools, autonomous behavior, streaming jobs, or Step 9 work is included.

## Tests

Automated tests require no real API key and make no paid API calls:

- Backend context, provider HTTP/SSE parsing, status handling, cancellation and MVC
  tests use fake inputs or a loopback HTTP server.
- PostgreSQL Testcontainers verify durable USER/completion persistence, replay,
  retry after provider failure, context isolation, concurrency, cancellation,
  deadlines, and all existing CRUD/import behavior.
- Node tests split SSE frames and Unicode at arbitrary byte boundaries, validate
  event schemas, detect missing completion, and exercise cancellation.
- Isolated browser tests retain existing regressions and add incremental Unicode,
  Stop/Retry, errors, navigation, and duplicate prevention against a controlled SSE
  fixture. Legacy reducer unit tests remain; the unused production mock service
  is removed.
- Full-stack Playwright starts a fake Responses HTTP server on 4198, the real Java
  provider/BFF, and disposable PostgreSQL. It verifies actual streaming, persona
  input, Stop, retry, refresh, CRUD, and legacy import. It never reads development
  `.env` or connects to the development database.

Run normal frontend checks, `pnpm test:e2e`, `pnpm test:e2e:fullstack`, and
`./mvnw -B -ntp clean verify -Pintegration` from their respective directories.
A real OpenAI smoke test was not performed: no API key was available locally.
After supplying one, use a short prompt and the configured output limit, confirm
incremental text and persistence after refresh, and test Stop once. Avoid repeated
paid calls solely for testing.

## Acceptance results — 2026-11-14

| Check                                                | Result                                     |
| ---------------------------------------------------- | ------------------------------------------ |
| TypeScript, ESLint, Prettier, English/Chinese parity | Passed                                     |
| Frontend unit tests                                  | 57 passed                                  |
| Isolated Chromium UI/BFF tests                       | 57 passed                                  |
| Full-stack browser workflows with fake OpenAI HTTP   | 3 passed                                   |
| Java unit/MVC/provider tests                         | 40 passed                                  |
| PostgreSQL integration tests                         | 24 passed                                  |
| Production build                                     | Passed through both browser configurations |
| Browser bundle server-configuration scan             | Passed                                     |
| Real OpenAI smoke test                               | Not executed: no local API key available   |

Automated tests use fake providers or fake HTTP and disposable PostgreSQL; no paid
calls were made. Original CRUD, import, English/Chinese, and keyboard/mobile
regressions remain. V1/V2, dependency versions, Java 25, Spring Boot 4.1.2, lockfile,
and Compose are preserved. Manual screen-reader, physical IME, and cross-browser
acceptance were not executed. Existing upstream Vite/JVM warnings are non-blocking.
No commits or Step 9 implementation were created.

Status: **READY WITH MINOR ISSUES** — automated acceptance passes; real-provider
smoke verification remains pending an API key. Cancellation remains best-effort
across network/process failure; retry controls are session-local, and coordination
is designed for one local backend instance.

## Changed files

Created:

```text
backend/STREAMING.md
backend/src/main/java/com/mortisai/generation/Cancellation.java
backend/src/main/java/com/mortisai/generation/ChatGenerationService.java
backend/src/main/java/com/mortisai/generation/ConversationContextBuilder.java
backend/src/main/java/com/mortisai/generation/GenerationController.java
backend/src/main/java/com/mortisai/generation/GenerationFailure.java
backend/src/main/java/com/mortisai/generation/GenerationStore.java
backend/src/main/java/com/mortisai/generation/LlmProvider.java
backend/src/main/java/com/mortisai/generation/LlmSettings.java
backend/src/main/java/com/mortisai/generation/OpenAiLlmProvider.java
backend/src/main/resources/db/migration/V3__add_chat_generations.sql
backend/src/test/java/com/mortisai/GenerationIT.java
backend/src/test/java/com/mortisai/generation/ConversationContextBuilderTest.java
backend/src/test/java/com/mortisai/generation/GenerationMvcTest.java
backend/src/test/java/com/mortisai/generation/OpenAiLlmProviderTest.java
frontend/app/features/chat/streaming/generation.ts
frontend/app/features/chat/streaming/sse.ts
frontend/app/routes/generate.ts
frontend/tests/e2e/streaming.spec.ts
frontend/tests/fullstack/streaming.spec.ts
frontend/tests/sse.test.mjs
frontend/tests/support/openai.mjs
```

Modified:

```text
.env.example
README.md
backend/README.md
backend/src/main/java/com/mortisai/common/exception/ApiExceptionHandler.java
backend/src/main/java/com/mortisai/message/MessageRepository.java
backend/src/main/resources/application.yml
backend/src/test/java/com/mortisai/BackendIT.java
backend/src/test/java/com/mortisai/LegacyImportIT.java
frontend/INTEGRATION.md
frontend/README.md
frontend/app/features/chat/ChatPanel.tsx
frontend/app/features/chat/components/ChatInput.tsx
frontend/app/features/chat/components/ChatMessageList.tsx
frontend/app/features/chat/hooks/useChat.ts
frontend/app/features/conversations/hooks/useConversationManager.ts
frontend/app/i18n/locales/en.json
frontend/app/i18n/locales/zh-CN.json
frontend/app/lib/api/messages.server.ts
frontend/app/lib/api/types.ts
frontend/app/routes.ts
frontend/app/routes/mutations.ts
frontend/playwright.fullstack.config.ts
frontend/tests/e2e/api-errors.spec.ts
frontend/tests/e2e/fixtures.ts
frontend/tests/support/backend.mjs
frontend/tests/support/fullstack.mjs
```

Removed:

```text
frontend/app/features/chat/services/mockChatService.ts
```
