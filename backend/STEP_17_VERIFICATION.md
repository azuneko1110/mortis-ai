# Step 17 verification report

Date: 2026-11-15. No commit was created and Step 18 was not started. The starting
working tree was clean. The root `.env` was not read or changed; tests use isolated
configuration and fake providers. Step 16 is implemented, including V11 and the
portrait browser locator fix, and remains covered by regression suites.

## Implementation summary and decisions

Added literal PostgreSQL message search, URL-addressable historical-message windows,
and complete Markdown/versioned JSON export. Search is a small sidebar dialog and
export formats are actions after Rename/Delete in existing conversation menus.
English and Simplified Chinese translations preserve the current Lavender UI.
Neither operation calls providers, modifies persistence, or changes generation/SSE.

The operational/API specification is [CHAT_SEARCH_EXPORT.md](CHAT_SEARCH_EXPORT.md).

## Database and search

No migration or dependency was added. Existing V1–V11 checksums are unchanged.
The `(conversation_id, created_at, id)` index supports scoped message windows and
batched exports. An unmeasured global text index is deliberately deferred:
all-conversation literal substring matching scans text, bounded by a three-second
SQL timeout and a result-page cap. No Elasticsearch, embeddings or pgvector search
is involved.

Search uses bound parameters and lower-case LIKE, escaping percent, underscore
and the chosen escape character. Current scope requires an existing conversation;
all scope derives associations from persisted rows. Results join existing
conversations, include current/null character identity, and return at most 220
plain-text preview code points instead of full histories. Queries are nonblank
and limited to 200 code points; page size defaults to 20 and caps at 50.

Newest timestamps sort first; UUID is only an exact-time tie breaker. Opaque
keyset cursors contain timestamp/UUID and a query/scope/conversation fingerprint.
They remain usable if the previous boundary row is deleted. They are not signed
or access tokens. Appended newer rows appear on a fresh first page.

## Jump-to-message and frontend state

The home loader uses a bounded window endpoint: latest 100, before/after up to
100, or a target with up to 50 earlier and 49 later messages. Every anchor is
looked up within the requested conversation. Explicit Older/Newer/Latest links
replace windows without duplicate rendering; legacy full-list API clients remain
supported. A layout effect focuses/scrolls the mounted target exactly once and CSS
briefly highlights it, with reduced-motion support. URLs preserve target identity
across refresh. Missing targets/conversations use existing safe error feedback.
Sending from history returns to the latest window; message IDs still deduplicate
confirmed streamed DTOs.

Search is explicitly submitted; typing alone sends no requests. Editing query or
scope cancels pending work, clears old results, and controller identity ignores
late responses. Native dialogs, labelled inputs/results, keyboard navigation,
loading/empty/error states and pagination have browser coverage.

## Export formats, resources and privacy

JSON uses `format: mortis-conversation`, schema `version: 1`, export time, selected
conversation/display identity and stable message IDs, roles, raw content and times.
Markdown uses fixed document/metadata headings and timestamped role/message-ID
sections. Titles, names and messages use literal text fences longer than any
backtick run in their contents, preventing forged headings/metadata or HTML.
Both preserve Unicode, line breaks and raw Step 14 expression markers in ascending
(timestamp, id) order. They are exports, not imports or complete database backups.

A repeatable-read snapshot batches at most 100 messages and prepares a private
system-temp file before successful HTTP headers. Limits: 64 MiB per export, four
simultaneous prepared/transferring exports, three seconds per statement, 30-second
batch deadline, 35-second transaction timeout, and 60-second BFF upstream timeout.
Preparation failures cannot silently yield partial successful files. Temp files
and permits are released on normal completion, preparation/commit errors and
transfer exceptions. Byte counts let clients reject incomplete transport results.
Browser buffering is bounded by the export limit plus chunk/Blob overhead.

Headers include UTF-8 Content-Type, no-store, nosniff and an attachment filename
based only on the conversation UUID/known format. The BFF passes an explicit
`X-Export-Bytes` decoded size so HTTP compression cannot invalidate completeness
checks. APIs do not accept filenames/paths. Exports contain no provider credentials,
provider reasoning, unrelated chat, logs, prompts, state, memory, lore or portraits.
Existing visible fictional monologue remains ordinary raw conversation content.
Files are not encrypted; browser/OS behavior controls downloaded-file storage.
The application retains its existing local/single-user access conventions.

## Automated verification

| Suite | Passed | Failed/errors | Skipped | Blocked |
| --- | ---: | ---: | ---: | ---: |
| Backend unit/MVC/provider | 216 | 0 | 0 | 0 |
| PostgreSQL integration | 86 | 0 | 0 | 0 |
| Frontend unit | 104 | 0 | 0 | 0 |
| Browser regression (Chromium, retries disabled) | 81 | 0 | 0 | 0 |
| Fake OpenAI full-stack | 17 | 0 | 0 | 0 |
| Fake Grok full-stack | 17 | 0 | 0 | 0 |
| **Total** | **521** | **0** | **0** | **0** |

Maven compilation/verify, TypeScript, ESLint, Prettier, translation parity,
production build and final diff whitespace checks pass. Full-stack suites run
sequentially against disposable PostgreSQL and local fake services. No existing
test was disabled. Browser builds exercise the production bundle.

Backend coverage includes literal multilingual matching, special characters,
validation, bounded previews, timestamp ties, cursor query binding, concurrent
appends, scoped windows, foreign/missing anchors, deleted rows, complete 250-message
exports across batches, raw expression text/Unicode, empty/detached identity,
HTTP headers/errors, safe Markdown fences, output size limits, four-export
capacity, idempotent close and cleanup when snapshot commit fails.

Frontend unit coverage includes query/scope bounds, plain bounded result parsing,
deduplication, refreshable jump URLs, safe format filenames and complete/failed/
oversized/compressed Unicode downloads. Browser coverage adds search scopes,
Chinese/Japanese/literal symbols, Load More, unloaded historical targets/refresh,
window pagination, stale-response cancellation, deleted targets, actual complete
Markdown/JSON downloads, export failure, Chinese labels, mobile and keyboard use.
Existing streaming, Stop/Retry, expression, state, lore and portrait suites run too.
The new full-stack case searches persisted generated replies, checks both exports,
excludes provider reasoning and replays a receipt without another inference call.

Issues found and corrected during verification: export downloads initially assumed
Content-Length survived HTTP compression; decoded-byte metadata now handles that.
Export actions initially changed the first keyboard menu destination; placing them
after Rename/Delete preserves existing keyboard behavior. HTTP empty-query and
browser error-text/menu-toggle assertions were corrected to match actual request
encoding and existing UI behavior. These failures were resolved, not skipped.

Verification commands (repository wrappers, Node 24):

```sh
cd backend
./mvnw verify -Pintegration
cd ../frontend
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm i18n:check
pnpm build
pnpm exec playwright test --retries=0
pnpm test:e2e:fullstack
pnpm test:e2e:xai
```

## Live providers, limitations and next steps

Live OpenAI and live Grok verification: **not run**, zero live verification runs
and zero paid API calls. Fake results validate protocol/persistence behavior, not
live credentials, availability or subjective model quality. Provider request
payloads, token budgets and SSE events are unchanged.

Known limits: global substring search is a text scan and can time out on large
databases; case folding follows PostgreSQL locale, without stemming/normalization.
Search sessions are not long-lived snapshots. Very large exports fail explicitly
at the size/time limits. Browser download buffering is bounded, not zero-copy.
A backend crash can leave private temp files for operator removal while stopped;
normal failures/commit failures are covered by cleanup. No export import, cloud
storage, new authentication, export jobs or Step 18 functionality was introduced.
Verification used local macOS Chromium/JDK 25/Node 24 and Docker PostgreSQL; no
separate Linux-host or other-browser verification was performed.

Recommended next steps: review the diff and operational guide, keep downloaded
chat files/private temp storage protected, and measure global search workloads
before considering a trigram index. No additional service is needed for this step.

## Files created

- `backend/CHAT_SEARCH_EXPORT.md`
- `backend/STEP_17_VERIFICATION.md`
- `backend/src/main/java/com/mortisai/chatarchive/ChatArchiveController.java`
- `backend/src/main/java/com/mortisai/chatarchive/ChatSearch.java`
- `backend/src/main/java/com/mortisai/chatarchive/ConversationExport.java`
- `backend/src/main/java/com/mortisai/chatarchive/ExportFailure.java`
- `backend/src/main/java/com/mortisai/chatarchive/MessageWindow.java`
- `backend/src/test/java/com/mortisai/ChatArchiveIT.java`
- `backend/src/test/java/com/mortisai/chatarchive/ChatArchiveTest.java`
- `backend/src/test/java/com/mortisai/chatarchive/ConversationExportTest.java`
- `frontend/app/features/chat-archive/ChatSearchDialog.tsx`
- `frontend/app/features/chat-archive/ConversationExportButtons.tsx`
- `frontend/app/features/chat-archive/download.ts`
- `frontend/app/features/chat-archive/model.ts`
- `frontend/app/lib/api/chat-archive.server.ts`
- `frontend/app/routes/chat-search.ts`
- `frontend/app/routes/conversation-export.ts`
- `frontend/tests/chat-archive.test.mjs`
- `frontend/tests/e2e/chat-archive.spec.ts`
- `frontend/tests/fullstack/chat-archive.spec.ts`

## Files modified

- `README.md`
- `backend/README.md`
- `backend/src/main/java/com/mortisai/common/exception/ApiExceptionHandler.java`
- `frontend/README.md`
- `frontend/app/app.css`
- `frontend/app/components/layout/AppSidebar.tsx`
- `frontend/app/features/chat/ChatPanel.tsx`
- `frontend/app/features/chat/components/ChatMessage.tsx`
- `frontend/app/features/chat/components/ChatMessageList.tsx`
- `frontend/app/features/chat/hooks/useChat.ts`
- `frontend/app/features/conversations/components/ConversationList.tsx`
- `frontend/app/i18n/locales/en.json`
- `frontend/app/i18n/locales/zh-CN.json`
- `frontend/app/routes.ts`
- `frontend/app/routes/home.tsx`
- `frontend/tests/e2e/api-errors.spec.ts`
- `frontend/tests/support/backend.mjs`

## Readiness

**READY FOR STEP 18**. All requested automated suites pass. Live-provider
verification remains explicitly unrun. No commit was created and Step 18 was
not started.
