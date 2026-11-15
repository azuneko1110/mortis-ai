# Step 16 verification report

Verification date: 2026-11-15. Changes are uncommitted. No Step 17 work was started.

## Implementation and architecture

Optional static portraits now work independently of text generation. A DEFAULT slot
and six optional existing mood slots are managed in the character editor. The
existing preset avatar remains the final fallback. Expression variants default to
off and never change emotion evaluation, relationship scores or provider payloads.

The backend owns validation, storage, scoped metadata and effective selection.
React Router loaders/mutations remain the frontend source of truth; there is no new
global state library or polling. A same-origin resource route relays verified PNGs.
Character DTOs and generation/SSE contracts do not acquire portrait fields.

The full operational/API guide is [CHARACTER_PORTRAITS.md](CHARACTER_PORTRAITS.md).

## V11 and private storage

V11 adds `characters.expression_variants_enabled DEFAULT FALSE`,
`character_portraits` and `portrait_cleanup`. Metadata has a cascading character FK,
unique character/slot and storage-key constraints, checked dimensions/size/type,
and UUID revisions. V1–V10 are unchanged; no development volume was reset.

Private local storage defaults to `./.mortis-ai/portraits` and can be configured with
`PORTRAIT_STORAGE_DIR`. UUID keys never incorporate filenames. Secure directory
operations anchor access to an open directory descriptor, reject object symlinks,
reserve new files and use same-directory moves. New directories/files use 0700/0600.
Storage opens lazily so unavailable portrait storage does not prevent chat startup.

Uploads are limited to 5 MiB and 4096 × 4096 pixels, decoded serially, stripped of
metadata and normalized to PNG (16 MiB output cap). Actual signatures, container
bounds, PNG checksums, JPEG termination and decoder warnings are validated. SVG,
GIF, APNG, animated WebP, truncation and malformed data are rejected. Transparent
PNG/WebP are preserved. JDK ImageIO handles PNG/JPEG; the only new production
library is the TwelveMonkeys WebP reader and its supporting modules. A bounded
helper handles its unsupported raw ALPH path; four predictor modes and compressed
alpha have regression coverage. Source references are in the operational guide.

Serving uses verified `image/png`, `nosniff`, revision ETags and revalidation.
APIs accept character IDs and known slots, never filesystem paths; response metadata
contains neither storage keys nor image binaries. Original filenames are sanitized,
length-bounded Unicode metadata only. Existing application authorization conventions
are preserved; this remains the existing single-user/local prototype.

## Default portraits, variants and chat

DEFAULT is independent of NEUTRAL. The six variant names come from the existing
Mood enum: NEUTRAL, HAPPY, SAD, WORRIED, FRUSTRATED and CALM. Disabled resolution
uses DEFAULT without reading emotional state and retains uploaded variants. Enabled
resolution uses the existing effective mood, then DEFAULT, then the preset icon.
There is no new emotional model or inference call.

The editor supports preview, upload, replace, confirmed removal, pending/error
states, duplicate-submit protection and English/Simplified Chinese labels. Preview
object URLs are revoked. Variant controls collapse when disabled. Portrait changes
save independently of the existing text form. A new character is saved before files
can be attached.

Chat uses existing small avatars in the header, assistant bubbles and typing
indicator. Existing revalidation refreshes selection; historical bubbles deliberately
show the character's current portrait. No image/expression history is stored in
messages. Broken images fall back even if failure happened before hydration. The
character detail view uses DEFAULT; library cards retain their preset icons.

## Replacement, deletion and recovery

SQL reserves each key before any file creation. New files become metadata references
only after a transactional character/reservation lock. Previous objects are queued
for deletion in the same transaction as replacement or character deletion, and are
removed after commit. A failed upload makes its durable reservation eligible for
cleanup; an uncertain commit outcome cannot blindly delete a referenced object.

Cleanup locks at most 20 eligible rows per invocation, checks references and retains
failed work with safe warnings. Expired/reclaimed reservations cannot subsequently
commit an object reference. A bounded manual recovery endpoint,
`POST /api/v1/portraits/cleanup`, accepts no keys/paths. It also recovers crash-left
reservations after their one-hour safety window. No background scheduler is added.
Back up PostgreSQL and the portrait directory together; restore matching snapshots.

## Compatibility and automated results

All verification uses disposable PostgreSQL, local fixtures, fake-provider servers
and Chromium. Existing memory, summaries, lore, expression rendering, state,
initiative, Stop/Retry and receipt suites run alongside the portrait coverage.

| Suite | Passed | Failed/errors | Skipped | Blocked |
| --- | ---: | ---: | ---: | ---: |
| Backend unit/MVC/provider | 202 | 0 | 0 | 0 |
| PostgreSQL integration | 79 | 0 | 0 | 0 |
| Frontend unit | 96 | 0 | 0 | 0 |
| Browser regression (Chromium) | 77 | 0 | 0 | 0 |
| Fake OpenAI full-stack | 16 | 0 | 0 | 0 |
| Fake Grok full-stack | 16 | 0 | 0 | 0 |
| **Total** | **486** | **0** | **0** | **0** |

Maven compilation/verify, TypeScript, ESLint, Prettier, translation parity and the
production frontend build pass. Final `git diff --check` is clean. Tests use Java 25,
Node 24 and the repository wrappers/scripts. Provider suites run sequentially.

Commands:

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
pnpm test:e2e
pnpm test:e2e:fullstack
pnpm test:e2e:xai
```

Portrait-specific backend tests cover formats/transparency, limits, corrupt images,
symlinks/traversal, storage failures, safe HTTP headers/errors, character isolation,
all moods, disabled state behavior, missing objects, replacement/rollback and cleanup
failures. PostgreSQL tests cover V10→V11 preservation/defaults, constraints, settings,
character deletion and durable cleanup recovery. Browser tests exercise editor
workflows, preview, confirmations/keyboard use, translation, mobile layout, fallback
and failure/retry. The new test runs against each fake provider and verifies actual
uploads, existing mood selection, SSE completion, exactly one inference call, no
portrait data in the provider request, and receipt replay without another call.

Issues found during verification were corrected: Spring's multipart handler now
overrides its inherited handler; raw WebP alpha is explicitly restored; the setting
checkbox maintains its pending value; and failed images are detected on hydration.
The missing-image browser test uses a persistent deterministic failure, and avatar
assertions reflect the existing bubble layout. No failing checks remain hidden by
skips or retries.

## Live verification, limitations and next steps

Live OpenAI and live Grok were **not run** (0 live verification runs, 0 paid API
calls). Fake-provider results verify protocol/application behavior, not live service
availability, credentials or a model's subjective output quality.

Portrait file operations require POSIX attributes and SecureDirectoryStream, verified
here on macOS; a separate Linux-host run was not performed. Unsupported filesystems fail closed; ordinary chat can still start.
There is no Windows-specific storage fallback. Unusually encoded images or normalized
outputs above 16 MiB are rejected. There is no resize/crop, cloud storage, automatic
cleanup sweeper or portrait version archive. Filesystem/SQL cannot be a distributed
atomic transaction; hardware loss and inconsistent external restores require backups.
Already-rendered pages can retain an old decoded avatar until the next existing
refresh. Current mood changes refresh through existing navigation/revalidation.

Recommended next steps: review the diff, set a persistent private storage path for
deployment, include that directory in database backup/restore procedures, and use
the bounded recovery endpoint after storage incidents. Live-provider verification
is an optional separate user-authorized exercise. No extra infrastructure is needed.

## File inventory

### Created

- `backend/CHARACTER_PORTRAITS.md`
- `backend/STEP_16_VERIFICATION.md`
- `backend/src/main/java/com/mortisai/portrait/PortraitCleanup.java`
- `backend/src/main/java/com/mortisai/portrait/PortraitCleanupListener.java`
- `backend/src/main/java/com/mortisai/portrait/PortraitController.java`
- `backend/src/main/java/com/mortisai/portrait/PortraitImages.java`
- `backend/src/main/java/com/mortisai/portrait/PortraitRecoveryController.java`
- `backend/src/main/java/com/mortisai/portrait/PortraitService.java`
- `backend/src/main/java/com/mortisai/portrait/PortraitStorage.java`
- `backend/src/main/java/com/mortisai/portrait/PortraitStorageException.java`
- `backend/src/main/java/com/mortisai/portrait/PortraitStore.java`
- `backend/src/main/java/com/mortisai/portrait/Portraits.java`
- `backend/src/main/resources/db/migration/V11__add_character_portraits.sql`
- `backend/src/test/java/com/mortisai/PortraitIT.java`
- `backend/src/test/java/com/mortisai/PortraitMigrationIT.java`
- `backend/src/test/java/com/mortisai/portrait/PortraitCleanupTest.java`
- `backend/src/test/java/com/mortisai/portrait/PortraitImagesTest.java`
- `backend/src/test/java/com/mortisai/portrait/PortraitMvcTest.java`
- `backend/src/test/java/com/mortisai/portrait/PortraitServiceTest.java`
- `backend/src/test/java/com/mortisai/portrait/PortraitStorageTest.java`
- `backend/src/test/resources/application.properties`
- `backend/src/test/resources/portraits/compressed.webp`
- `backend/src/test/resources/portraits/static.jpeg`
- `backend/src/test/resources/portraits/static.png`
- `backend/src/test/resources/portraits/static.webp`
- `frontend/app/features/portraits/PortraitEditor.tsx`
- `frontend/app/features/portraits/model.ts`
- `frontend/app/lib/api/portraits.server.ts`
- `frontend/app/routes/portraits.ts`
- `frontend/tests/e2e/portraits.spec.ts`
- `frontend/tests/fullstack/portraits.spec.ts`
- `frontend/tests/portraits.test.mjs`

### Modified

- `.env.example`
- `.gitignore`
- `README.md`
- `backend/README.md`
- `backend/pom.xml`
- `backend/src/main/java/com/mortisai/character/Character.java`
- `backend/src/main/java/com/mortisai/character/CharacterService.java`
- `backend/src/main/java/com/mortisai/common/exception/ApiExceptionHandler.java`
- `backend/src/main/resources/application.yml`
- `backend/src/test/java/com/mortisai/BackendIT.java`
- `backend/src/test/java/com/mortisai/CharacterStateIT.java`
- `backend/src/test/java/com/mortisai/ConversationSummaryIT.java`
- `backend/src/test/java/com/mortisai/ExpressionMigrationIT.java`
- `backend/src/test/java/com/mortisai/GenerationIT.java`
- `backend/src/test/java/com/mortisai/LegacyImportIT.java`
- `backend/src/test/java/com/mortisai/LoreMigrationIT.java`
- `backend/src/test/java/com/mortisai/MemoryIT.java`
- `backend/src/test/java/com/mortisai/SemanticMemoryIT.java`
- `backend/src/test/java/com/mortisai/character/CharacterServiceTest.java`
- `frontend/README.md`
- `frontend/app/features/characters/components/CharacterAvatar.tsx`
- `frontend/app/features/chat/ChatPanel.tsx`
- `frontend/app/features/chat/components/ChatAvatar.tsx`
- `frontend/app/features/chat/components/ChatMessage.tsx`
- `frontend/app/features/chat/components/ChatMessageList.tsx`
- `frontend/app/features/chat/components/TypingIndicator.tsx`
- `frontend/app/features/chat/hooks/useChat.ts`
- `frontend/app/i18n/locales/en.json`
- `frontend/app/i18n/locales/zh-CN.json`
- `frontend/app/lib/api/client.server.ts`
- `frontend/app/routes.ts`
- `frontend/app/routes/characters-detail.tsx`
- `frontend/app/routes/characters-edit.tsx`
- `frontend/app/routes/characters-new.tsx`
- `frontend/app/routes/home.tsx`
- `frontend/tests/support/backend.mjs`
- `frontend/tests/support/fullstack.mjs`

## Readiness

**READY FOR STEP 17**. All requested automated suites pass. Live-provider tests
remain explicitly unrun; the storage/filesystem limitations are documented. No
commit was created and Step 17 was not started.
