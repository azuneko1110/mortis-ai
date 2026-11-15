# Chat search and conversation export (Step 17)

Search and export use persisted chat messages only. They do not call an LLM,
embedding service or any third party, modify messages, change receipts, or change
the browser SSE contract. Unfinished assistant deltas remain outside PostgreSQL
and cannot appear. A saved user message from a stopped/failed turn remains eligible
under the application's existing persistence semantics. Step 16 portraits remain
implemented and independent of both features.

## Search architecture and matching

`GET /api/v1/messages/search` accepts:

| Parameter | Values / default |
| --- | --- |
| `q` | Required nonblank text, trimmed, at most 200 Unicode code points |
| `scope` | `ALL_CONVERSATIONS` (default), or `CURRENT_CONVERSATION` |
| `conversationId` | Required only for CURRENT_CONVERSATION; rejected for ALL_CONVERSATIONS |
| `limit` | 1–50, default 20 |
| `cursor` | Optional opaque next-page token, at most 512 characters |

The query joins messages to existing conversations and optionally their current
character. PostgreSQL `lower(content) LIKE lower(?) ESCAPE '!'` performs literal,
case-insensitive substring matching. `%`, `_` and `!` are escaped in the bound
parameter; backslashes remain literal. English, Simplified Chinese, Japanese and
mixed text work without tokenization, regular expressions, pgvector or a search
service. Case folding follows the database locale; Unicode normalization, stemming,
semantic similarity and language-specific word segmentation are not provided.

Results contain `messageId`, `conversationId`, `conversationTitle`, nullable
`characterId`/`characterName`, `messageRole`, `createdAt`, and `previewText`. Previews
are plain raw text (never HTML), at most 220 Unicode code points starting up to ten
characters before the match. This accommodates the maximum 200-character query.
Raw expression tags may appear literally in previews; React escapes them. No
conversation history, character prompts, memories, Lorebook or state accompanies a
result. Deleted conversations/messages disappear from subsequent queries. A deleted
character leaves its existing detached conversation searchable with null identity.

Results sort by **created_at DESC, id DESC**. Timestamps define chronology; the UUID
only deterministically breaks exact timestamp ties, matching existing message
ordering. Keyset pagination compares both fields and does not depend on offsets or
the cursor message still existing. Cursors include a fingerprint of query, scope
and conversation; changing those requires a new first page. They contain no secret,
are not authorization tokens, and are not signed. Newly appended newer messages
appear on a fresh search, not in the middle of an existing pagination session.

The SQL returns at most limit+1 bounded snippets and has a three-second statement
timeout. CURRENT_CONVERSATION uses the existing conversation/order index. ALL scans
persisted message text; leading-substring LIKE cannot use a normal B-tree text
index. No V12 migration or index is added without measurements justifying its cost.
Very large databases may require a separately measured pg_trgm index later; no such
extension/infrastructure is required now. Search responses use `Cache-Control:
no-store`. Invalid requests use existing 400 ProblemDetails; absent conversations
use 404. Existing single-user/loopback access conventions apply; no authentication
framework or new cross-user access model is introduced.

## Search UI and direct navigation

A small **Search chats / 搜索聊天** button sits in the existing sidebar. Its native
modal dialog has a labelled query field, Current/All selector, submit button,
loading/empty/error states, timestamped results and Load More. Search happens only
on explicit submission, not on each keystroke. Editing the input/scope cancels any
pending request and clears old results; controller identity prevents late responses
from replacing a newer query. The current-conversation option is unavailable
without a selection. Keyboard dialog behavior, plain text results and English/
Simplified Chinese labels use the existing visual style.

Results navigate to `/?conversation=<UUID>&message=<UUID>`. The home loader calls
`GET /api/v1/conversations/{id}/messages/window`, rather than loading the complete
history. The window API accepts at most one of `target`, `before`, `after`:

- No anchor: latest 100 persisted messages, chronologically sorted.
- Target: up to 50 earlier messages plus the target and up to 49 later messages.
- Before/after: up to 100 messages on the specified side, without overlap.

Every anchor is looked up **within** the requested conversation; a foreign/deleted
anchor is 404. Responses include `messages`, `hasOlder`, `hasNewer`, and use a
repeatable-read snapshot and no-store. Older/Newer/Latest links replace the window
without duplicating messages. The old full-list messages endpoint remains available
for existing clients, imports and compatibility; the browser no longer needs it for
ordinary history loading.

Once the target element mounts, a layout effect focuses it and scrolls it into view.
A short CSS highlight runs once; reduced-motion users receive a static outline.
There is no sleep or polling used for scrolling. Refresh retains the URL target.
Normal manual scrolling remains usable, and sending from a historical view first
returns to the latest window. Missing targets/conversations show the existing safe
not-found feedback and leave navigation available. Existing confirmed SSE DTOs are
still merged by message ID, and provider events are unchanged.

## Export API and formats

`GET /api/v1/conversations/{id}/export?format=markdown|json` exports **all** persisted
messages for just that conversation, independently of the displayed window.
The default format is markdown; unsupported formats are 400 and missing
conversations 404. Export does not mutate conversations, receipts or timestamps.

Responses use UTF-8, `Content-Disposition: attachment`, `nosniff`, a complete byte
length and `Cache-Control: no-store`. The safe filename is
`mortis-conversation-<UUID>.md` or `.json`; user titles never form header/filename
values. The same-origin BFF relays only validated identifiers/formats and safe
headers. Its `X-Export-Bytes` header carries the exact decoded byte count even when
HTTP middleware compresses/removes Content-Length. The browser validates decoded
size and completeness before creating a download Blob; a failed/truncated response
never becomes a successful partial download.

### Markdown

The document has a fixed `# Mortis AI Conversation` heading, separate title and
character sections, export timestamp and conversation ID, then timestamped USER /
ASSISTANT message sections with message IDs in chronological order. Titles, names
and message contents are **literal text fenced code blocks**. The backtick delimiter
is longer than every backtick run in that text. Consequently text cannot close its
block or impersonate document metadata/headings, and HTML is literal. Unicode,
line breaks, action/narration/internal-monologue expression markers and original
content are preserved. This deliberately favors safe faithful text over executing
message-authored Markdown or HTML. Metadata/header labels are deterministic English;
UI download controls are bilingual. No character prompt is exported.

### JSON version 1

```json
{
  "format": "mortis-conversation",
  "version": 1,
  "exportedAt": "2026-11-15T00:00:00Z",
  "conversation": {
    "id": "<UUID>",
    "title": "Conversation title",
    "character": { "id": "<UUID or null>", "name": "Name or null" }
  },
  "messages": [
    { "id": "<UUID>", "role": "USER", "content": "Raw text", "createdAt": "2026-11-15T00:00:00Z" }
  ]
}
```

The character fields are both null for generic/detached conversations. Empty
conversations have an empty messages array. IDs are stable and content is raw;
JSON escaping is serialization, not content removal. Messages sort by created_at
ASC, id ASC. This is an export schema, **not an import feature or database backup**.

## Resource use, consistency and failures

An export transaction uses a repeatable-read PostgreSQL snapshot, so concurrent
appends/deletes/renames cannot mix versions across batches. JDBC reads at most 100
messages per keyset batch using the existing index. It does not materialize the
entire conversation in application memory. Output is written to a private JDK
system-temp file with an opaque name before any successful download headers are
sent. This also detects preparation failures before returning a partial 200 file.

Each export is limited to **64 MiB**, with **four simultaneous prepared/transferring
exports** per backend process, three seconds per SQL statement and a 30-second
batch-loop deadline (35-second transaction timeout). Oversized exports fail with
413; unavailable preparation/capacity fails with safe 503 errors. No output is
silently truncated. The frontend BFF has a 60-second upstream timeout; the browser
buffers at most the 64 MiB decoded output plus bounded chunk/Blob overhead before
downloading. Extremely large conversations must be reduced or handled by a future
explicit larger-export design rather than bypassing these limits.

Prepared files and concurrency permits are released on normal completion, failed
preparation, snapshot commit failure and download exceptions. Client disconnects
cause transfer failure and cleanup; the exact transport cannot be atomic, so byte
counts let clients reject incomplete downloads. No export job/scheduler is added.
A process/host crash can leave a private `mortis-export-*.tmp` file in the system
JDK temp directory; operators can remove stale files while the backend is stopped.
Cleanup failures emit a generic warning without conversation text or paths.

## Privacy, compatibility and limitations

Only the selected conversation and its current display identity are exported.
There are no API keys, internal provider reasoning, application logs, unrelated
messages, memories, Lorebook, state, portrait files or character system prompts.
Fictional internal monologue already saved as visible Step 14 message text is raw
conversation content and is preserved. Provider reasoning remains excluded by the
existing generation pipeline. Content is not sent to external services or analytics,
and complete conversations are not logged by this feature.

Downloads are **not encrypted**. The browser/OS controls the destination, retention,
backups and sharing of the downloaded file. Export temporary files contain private
chat data; protect the local system and temp directory accordingly. The application
remains a local prototype without multi-user authentication.

OpenAI/Grok requests, SSE started/delta/completed/error, Stop, Retry, generation
receipts, personality, budgets, memory, summaries, state, initiative, expressions,
lore and portraits are unchanged. No paid inference is required. Search indexes
persisted raw text only, not an in-flight response or hidden provider reasoning.
A search pagination session is not a long-lived database snapshot; new/deleted data
can change subsequent pages, while keyset boundaries avoid offset shifts/duplicates.
Very long history now uses explicit bounded Older/Newer windows, without full-list
browser hydration. Native files are not a restore/import mechanism.

See [the Step 17 verification report](STEP_17_VERIFICATION.md) for exact final test
counts, file inventory, live-provider status and readiness.
