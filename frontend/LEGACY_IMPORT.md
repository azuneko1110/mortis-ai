# Step 7.1: explicit legacy browser import

## How to import

1. Start PostgreSQL, the Java 25 / Spring Boot 4.1.2 backend, and the frontend as
   described in the [root README](../README.md).
2. Open Mortis AI using the **same browser profile and exact site origin** that
   saved the old data. `localhost:5173`, `127.0.0.1:5173`, and another port have
   separate storage; the application cannot read another origin's data.
3. Choose **Import browser data** in the sidebar (or visit `/import`).
4. Click **Preview browser data**. Review the character, conversation, and message
   counts and timestamp policy. Opening the page alone never reads legacy data.
5. Check the confirmation box, then choose **Import confirmed data**. A successful
   result shows confirmed counts and offers to open the imported conversation.

Original browser data is always kept. There is no automatic import, merge,
synchronization, deletion, or cleanup option. Language preferences are unaffected.
Nothing in this feature resets or replaces existing backend records.

## Validation and limits

Only the version-1 `mortis-ai:characters:v1` and
`mortis-ai:conversations:v1` snapshots are supported. Either store may be absent
if no relationships depend on it. Corrupt or unsupported stores are errors,
not empty fallbacks. Validation checks required fields, field limits, avatar and
role allowlists, unique IDs, references, dates, and message/conversation timelines.
All referenced characters and conversations must be in the same preview. Orphaned
references are rejected rather than silently detached. Existing legacy character
and title normalization still applies; message content is preserved literally.

Limits are 2 MiB UTF-8 for source data and the submitted snapshot, 100 characters,
500 conversations, and 5,000 messages. Source IDs must be nonblank and at most
128 characters. NUL content is rejected because PostgreSQL text cannot store it.
Dates must use the legacy canonical ISO millisecond format, in years 0001–9999,
and a conversation's creation/update times must contain its original messages.
The BFF and backend also bound incoming body reads; direct API requests receive
backend validation independently of the browser.

No records are imported if any part of a snapshot is invalid. Reduce an oversized
snapshot or repair a backup of invalid source data before trying again; there is
no partial import mode. An empty source produces an explicit message.

## Persistence and ordering

The browser holds an immutable preview in temporary UI state. After confirmation,
a fetcher calls the existing same-origin BFF resource action with `legacy.import`.
The server-only client posts to `POST /api/v1/imports/legacy`; the browser never
receives backend URLs or database configuration. Successful receipt mappings are
validated against the submitted snapshot before displaying completion. Framework
revalidation updates the character library and conversation sidebar.

The backend validates the complete snapshot and then imports it in one transaction:

- Generate backend UUIDs and map old character, conversation, and message IDs.
- Insert characters, then conversations with mapped nullable associations, then
  messages with mapped parents and uppercase USER/ASSISTANT roles.
- Preserve original character dates, conversation creation dates, and message
  contents. Sort messages by saved time within each conversation, retaining their
  source array order for equal times. If a timestamp is not later than its
  predecessor, advance it to the predecessor plus one microsecond. Raise the
  conversation's update time only when needed to contain these adjustments.
- Save the receipt and source-ID mappings in the same transaction.

JDBC batches are used specifically for this bounded import so imported metadata
can be preserved without changing existing JPA constructors, CRUD semantics, or
normal message append behavior. No existing entities or business endpoints changed.
The assistant import only restores saved prototype messages; it generates no reply.

## Safe retries and one-time behavior

The backend computes a SHA-256 fingerprint of a canonical typed snapshot. Character
and conversation array order and cross-chat message interleaving do not matter;
message order for equal timestamps does. Active selection and browser preferences
are excluded. The server does not trust a client-supplied import ID or digest.

A PostgreSQL transaction advisory lock serializes requests for the same fingerprint.
A persisted receipt returns **200 / replayed**, with the same original mappings;
a new committed import returns **201**. Identical retries after refresh, a timeout,
a lost success response, or simultaneous submissions do not copy data again.

Different snapshots that overlap any previously imported source IDs are rejected
with **409 / legacy_import_overlap**. A database uniqueness constraint protects
this rule even when different snapshots arrive concurrently. This is a one-time
migration, not incremental synchronization: later edits or additions in an
already imported browser snapshot must not be used to recreate old records.

Flyway `V2__add_legacy_import_receipts.sql` adds `legacy_import_receipts` and
`legacy_import_items`. It leaves V1 and existing records unchanged. Receipts store
only fingerprints, timestamps, counts through mapping lists, and ID mappings—not
character text or chat transcripts. They intentionally survive deletion of imported
entities; repeating a completed import never resurrects deleted data. A historical
receipt's conversation link may therefore lead to a not-found page after deletion.
Do not remove these tables to retry a failed request.

## Failure behavior

Validation failures and database failures roll back the entire transaction,
including the receipt. There are no partial commits to reconcile. Validation
ProblemDetail responses identify rejected fields; SQL details and stack traces
are not exposed. All browser messages are translated into English and Simplified
Chinese.

A network failure can make the outcome uncertain. Keep the existing preview and
retry it: the durable receipt resolves an already completed request safely. The
original LocalStorage values are not modified on success or failure. There is no
browser completion flag whose loss could enable duplicates. While importing, the
confirmation controls are disabled and progress is announced; completion receives
keyboard focus. Leaving the page does not promise to cancel a committed backend
transaction, so use the same source snapshot when checking its outcome.

## Verification

Run the normal frontend quality checks and `pnpm test:e2e`. Node tests cover
preview validation, byte/count limits, preservation, and receipt validation.
Browser tests use the isolated REST fixture to verify explicit confirmation,
refresh/retry, ambiguous success, overlap errors, unchanged source data, Chinese,
mobile layout, and focus. Existing regressions are retained.

Run `./mvnw -B -ntp clean verify -Pintegration` from `backend/` with JDK 25 and
Docker. `LegacyImportIT` uses disposable PostgreSQL 17 to test real HTTP imports,
metadata/relationship preservation, tied ordering, durable/canonical retries,
concurrent identical and overlapping imports, validation/size limits, complete
rollback after a database constraint failure, and no resurrection after deletion.
It also verifies a long run of tied timestamps across a millisecond boundary.

`pnpm test:e2e:fullstack` runs the original full-stack workflow plus browser import,
refresh, and repeat-import verification against a separate disposable PostgreSQL
container. Neither suite connects to or resets the development database. Keep the
existing unauthenticated API on loopback; authentication and real AI remain outside
Step 7.1.

## Acceptance results — 2026-11-14

| Check                                                | Result                                     |
| ---------------------------------------------------- | ------------------------------------------ |
| TypeScript, ESLint, Prettier, English/Chinese parity | Passed                                     |
| Frontend Node unit tests                             | 50 passed                                  |
| Isolated Chromium UI/BFF tests                       | 51 passed                                  |
| Real full-stack browser workflows                    | 2 passed                                   |
| Java service/MVC tests                               | 29 passed                                  |
| PostgreSQL integration tests                         | 17 passed (10 import + 7 existing)         |
| Production build                                     | Passed through both browser configurations |
| Git whitespace checks                                | Passed                                     |

The full-stack tests use disposable PostgreSQL, never the development database.
The original CRUD workflow remains intact alongside the new confirmed import,
ordered history, refresh, and repeat-import workflow. No required checks were
skipped. Manual screen-reader, physical IME, and additional browser-engine checks
were not performed. Existing upstream Vite and JVM warnings remain non-blocking.
No dependency versions, Java/Spring Boot versions, lockfile, Compose configuration,
or applied V1 migration changed. No commit or Step 8 implementation was created.

Restart the development backend to apply the additive V2 migration and serve the
new import endpoint. Then open **Import browser data** in the frontend sidebar.
