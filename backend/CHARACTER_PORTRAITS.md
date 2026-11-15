# Character portraits (Step 16)

Portraits are optional, static identity images for the existing text-first chatbot.
There are no large sprites, animation, voice, image generation, visual-novel mode,
new model providers or portrait-related AI requests. Existing preset avatars remain
the fallback. Character library cards display the DEFAULT image, with preset icons
as their fallback.

## Storage and V11

`V11__add_character_portraits.sql` adds:

- `characters.expression_variants_enabled`, non-null and default **false** for
  existing/new characters and legacy imports. It is mapped by JPA and managed
  through the dedicated portrait-settings endpoint, so old character PUT clients
  neither see nor reset it. It does not change character personality timestamps.
- `character_portraits`: UUID metadata/revision, character FK with cascade delete,
  expression, unique opaque storage key, sanitized original basename, verified
  content type, normalized byte size, dimensions and UTC timestamps. Each
  `(character_id, expression)` has at most one row. Binary image data is not in SQL.
- `portrait_cleanup`: durable object reservations and retired-file cleanup work,
  independent of character lifetime. No scheduler/background-job framework is added.

Migrations V1–V10 and original messages, memories, summaries, lore and character
state are unchanged. The development database volume is not reset.

Set `PORTRAIT_STORAGE_DIR` (default `./.mortis-ai/portraits`, relative to the backend
working directory). This private directory is gitignored and must stay outside
frontend public/build directories and any web-server document root. No filesystem
path or storage key appears in portrait/character API responses. Original filenames
are only bounded metadata: path components/control characters are removed, Unicode
code points are preserved, and names never become storage paths.

Files use server-generated UUID keys and normalized `.png` objects. Access is
anchored to an open Java `SecureDirectoryStream`; all object opens reject symlinks.
New directories/files use POSIX 0700/0600 permissions. Traversal and arbitrary file
reads are not exposed. A symlink storage root is rejected. Renaming/replacing the
root path after it opens cannot redirect the pinned directory descriptor.

Storage opens lazily: unavailable/unsafe storage does not prevent ordinary chat
startup. Portrait writes fail safely and avatars fall back. The portrait filesystem
must support POSIX attributes and `SecureDirectoryStream` (verified here on macOS).
Filesystems/platforms without those guarantees fail closed for file operations;
there is no weaker symlink-following fallback. Storage location is trusted operator
configuration, not a user-upload parameter.

## Upload validation and formats

Accepted source formats are static **PNG, JPEG and WebP**, including transparent
PNG/WebP. Extensions and client MIME types are ignored for validation.

- Input limit: **5 MiB**; multipart request limit: **6 MiB**.
- Dimension limit: **4096 × 4096**; dimensions are inspected before pixel allocation.
- Processing is limited to one image decoder at a time; simultaneous decoding
  attempts fail with a safe retryable validation message rather than an unbounded queue.
- Normalized output limit: **16 MiB**. A high-entropy image can fit the input limit
  but exceed this limit after PNG normalization; choose a smaller source in that case.
- The frontend relay bounds multipart bodies to 5 MiB plus 64 KiB overhead and
  small settings/deletion bodies to 256 bytes before parsing them.

The backend checks signatures/container bounds, decodes exactly one image and
re-encodes pixels to a new PNG. PNG checksums/chunk structure and JPEG termination
are checked; decoder corruption warnings are rejected. SVG, GIF, APNG animation
chunks, WebP animation flags/frames, unsupported formats, oversized dimensions,
truncation and malformed data are rejected. Metadata is not copied into stored PNGs.
This is normalization, not an image-editing feature: images are not resized/cropped.

PNG/JPEG decoding and PNG encoding use JDK ImageIO. The only added production
library is the small WebP reader module from
[TwelveMonkeys ImageIO 3.15.3](https://github.com/haraldk/TwelveMonkeys/releases/tag/twelvemonkeys-3.15.3),
with its normal supporting modules. No unrelated dependencies are upgraded.
The reader handles compressed/lossless WebP decoding; its raw ALPH path leaves
pixels opaque, so a bounded application helper restores the uncompressed alpha
plane according to the [WebP container specification](https://developers.google.com/speed/webp/docs/riff_container).
Tests cover compressed transparency and all four raw-alpha predictor modes.

## Default and optional expression variants

The **DEFAULT** slot is independent of all expression variants. Variants derive
from Step 11's existing `Mood` values, without a new emotional-state enum:

| Existing effective mood | Preferred variant when enabled |
| --- | --- |
| NEUTRAL | NEUTRAL |
| HAPPY | HAPPY |
| SAD | SAD |
| WORRIED | WORRIED |
| FRUSTRATED | FRUSTRATED |
| CALM | CALM |

When variants are **off**, resolution uses only DEFAULT and does not read emotional
state. Uploaded variants remain stored. When **on**, the existing state service
supplies the effective mood (including its existing lazy decay); resolution tries
that variant, then DEFAULT, then the preset avatar. Missing files and unavailable
state use graceful fallbacks. No relationship/emotion values or evaluation behavior
are changed. No new detection, inference, polling or mood persistence is introduced.

Portrait metadata is refreshed through existing React Router loaders and mutation/
chat revalidation. If an image fails between metadata retrieval and image loading,
the avatar tries its default source, then the icon. Attachment-time checks also
handle image failures that occurred before React hydration attached event handlers.

Historical assistant bubbles intentionally use the character's **current** portrait,
not the emotion or image at the original timestamp. Nothing is added to message
records for portrait history. User message styling is unchanged. Portraits remain
32-pixel chat avatars and a small character detail avatar; the editor provides a
larger bounded preview. The default image remains the detail-page and compact chat-header identity image;
message bubbles and the typing indicator continue to use the current optional
expression portrait.

## Editor and frontend state

After creating a character, open **Edit Character / 编辑角色**. The existing editor
contains a separate Character Portraits section with default preview/upload/replace/
remove and an explicit Enable Expression Variants checkbox. Enabling reveals all
six optional mood slots; disabling collapses controls without deleting images.
Portrait changes save independently of the text character form.

Controls have English/Simplified Chinese labels, native keyboard behavior, upload
pending state, size validation, safe backend errors, meaningful alt text and
confirmation before removal. Duplicate upload submissions are guarded. Failed
uploads retain the selection for retry; temporary browser object URLs are revoked
when changed or unmounted. The setting shows a pending value while saving and
returns to authoritative backend state on failure. No binaries use LocalStorage.

Completed image revisions change logical URLs. Missing storage objects show
fallbacks instead of blocking character/chat loaders. Small avatars preserve the
existing Lavender layout and mobile wrapping. No global state library is added.

## API and serving

Character routes use `/api/v1/characters/{characterId}`:

| Method | Path suffix | Behavior |
| --- | --- | --- |
| GET | `/portraits` | Metadata, enabled flag and effective selected expression |
| POST | `/portraits/{expression}` | Multipart `file`; validate/normalize and create or replace; 200 metadata |
| GET | `/portraits/{expression}` | Verified PNG bytes, or 404 when metadata/object is missing |
| DELETE | `/portraits/{expression}` | Remove scoped metadata; retire object after commit; 204 |
| PUT | `/portrait-settings` | `{ "expressionVariantsEnabled": true/false }` |

Expressions are DEFAULT or a supported existing mood name. Metadata contains no
binary data, absolute paths or storage keys. Missing characters/slots are 404;
unsupported expressions/images are safe 400 ProblemDetails; multipart limits return
413; unavailable storage returns 503 `portrait_storage_unavailable`.

Images are backend-served with `Content-Type: image/png`,
`X-Content-Type-Options: nosniff`, UUID revision ETags and
`Cache-Control: no-cache, must-revalidate`. Matching conditional requests return 304
only for an existing image. Replacement changes the revision; deletion cannot
return a successful cached metadata/object lookup. The same-origin React Router
resource relay preserves safe image/cache headers and exposes no filesystem paths.
It constructs URLs from validated character IDs/slots, never model-selected URLs.

All scoping follows existing character-ID conventions. This loopback prototype
still has no multi-user authentication or new authorization framework. No provider
credentials are used or returned by portrait APIs.

## Replacement, rollback and cleanup

1. Validate and normalize the input, then reserve a new UUID in SQL **before**
   creating any filesystem object. Reservations are not cleanup-eligible for an hour.
2. Write a private temporary file, reserve a new target with CREATE_NEW and perform
   a secure same-directory rename. User filenames never influence either path.
3. Lock the character and reservation, replace metadata transactionally, remove the
   new reservation and enqueue the previous key. The old valid portrait remains
   untouched until this transaction commits.
4. An after-commit listener runs a separate cleanup transaction. It locks at most
   20 eligible queue rows, checks that each key is not referenced and deletes only
   those retired `.png`/`.tmp` objects. Keys are never reused for newer uploads.

If validation fails, no object is reserved/written. If writing or metadata persistence
fails, the new reservation becomes immediately cleanup-eligible when SQL is available.
If the database is unavailable, the original durable reservation survives for
later recovery. Unknown commit outcomes cannot blindly delete a referenced object.
An expired reservation removed by cleanup cannot subsequently commit metadata.

Character deletion locks the character and queues all keys in the same transaction
as the existing cascade/detachment behavior. Cleanup runs only after successful
commit. Failed cleanup logs a safe warning without paths/content and retains the
queue row. Stale queue rows that reference a current object never delete that object.
Missing files are safe/idempotent to clean. No periodic job is required.

For bounded manual recovery:

```sh
curl -X POST http://127.0.0.1:8080/api/v1/portraits/cleanup
```

Each call processes at most 20 eligible rows and returns `removed`/`pending` counts.
It accepts no paths or object keys. After storage repair or a crash, repeat as needed;
if nothing is removable, inspect permissions or wait for the one-hour reservation
window rather than running a tight retry loop. No animation, model or paid work is
performed. Files created by unsupported external tools are not automatically swept.

## Backup and restore

Back up **PostgreSQL and the configured portrait directory together**. The SQL rows
hold identity/references/settings/reservations; the directory holds pixels. A DB-only
backup cannot recover images, and copying files alone cannot reconstruct character
ownership or slots. Stop writes/the backend for a consistent backup, dump PostgreSQL,
and copy the private directory with permissions intact. Restore both to matching
points, set the storage path, start the backend and run bounded cleanup if needed.
Do not use `docker compose down --volumes` to add this feature.

Filesystem and SQL cannot form one distributed atomic transaction. The reservation/
retirement protocol handles normal failures and process interruptions, but storage
hardware/power loss and inconsistent external restores still require backups.
Already constructed browser pages may retain an old decoded image until their next
existing refresh; replacement/deletion revisions and revalidation prevent a permanent
stale cache. Current portraits are not archived per message.

## Compatibility, costs and limitations

Portrait operations are independent of normal inference. No image bytes, filenames,
settings, URLs or metadata enter OpenAI/Grok payloads. SSE event names, Stop, Retry,
receipts, raw expression text/rendering, memory, summaries, lore activation and all
prompt/output budgets are unchanged. There are no additional paid API calls.

Existing emotion state controls which avatar is displayed only when enabled. Normal
route revalidation, not polling, refreshes the displayed selection. Mood changes
outside the current page become visible on an existing refresh/navigation. Character
library cards request DEFAULT images through revalidating logical URLs, without
per-card metadata requests or emotional-state selection.

Unsupported filesystems fail closed for portrait operations while text chat remains
usable. Advanced/unusual images that cannot be decoded safely, produce corruption
warnings or exceed normalized size limits are rejected. Portraits have no crop,
resize or image-generation controls. Local backups and cleanup backlog management
remain operator responsibilities; there is no cloud storage or background sweeper.

Automated verification uses tiny local PNG/JPEG/WebP fixtures, disposable PostgreSQL,
fake OpenAI/Grok and Chromium. Live-provider tests are separate and were not run;
no paid provider or image-generation service was used. See [the Step 16 verification report](STEP_16_VERIFICATION.md)
for final counts, files and remaining follow-up recommendations.
