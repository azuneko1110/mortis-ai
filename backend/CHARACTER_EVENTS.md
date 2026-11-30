# Character Event Engine Foundation

Character events are owned-character progress, independent of conversations.
The foundation can derive eligibility, start an attempt, resolve a registered
outcome, and atomically apply relationship rewards and an optional one-stage
promotion. Authenticated gameplay APIs expose authored scenes and predefined
choices through the existing engine. The production definition catalog is empty
by default; a frontend event panel is available in character-bound Chat. Eligible turns
may produce an opt-in invitation. Starting the event requires player action.

## Definitions and registration

`CharacterEvent.Definition` is an immutable, server-owned record containing:

- A stable event ID and positive definition version.
- An optional character UUID; omitted UUID means any owned character, including
  user-created characters.
- An exact required relationship stage and minimum familiarity and trust.
- Prerequisite event IDs that must be completed for the same character and epoch.
- A `STORY` or `RELATIONSHIP_PROGRESSION` type.
- Registered resolution keys mapped to immutable `Outcome` records.

An outcome contains bounded familiarity/trust deltas and an optional promotion
target. An optional immutable `Presentation` contains a title, introduction,
ordered `Choice(id,text,outcomeKey)` records, and optional outcome narration. Choice
IDs must be unique and reference registered outcomes. Authored text is literal,
not a prompt or template: title up to 160 characters, introduction/narration up
to 4000, and choice text up to 500. Presentation requires 1–32 choices. Legacy strings render as plain narration. Optional structured narration/dialogue
bundles are described under Structured authored content below. There is no free-text resolver.
Definitions without presentation remain internal and are omitted from gameplay APIs.
Identifiers use lowercase letters, digits, dots, underscores, and hyphens, start
with a letter, and contain at most 80 characters. Definitions allow at most 32
prerequisites and 32 outcomes. Individual configured deltas are within -100..100.

`CharacterEventRegistry` collects trusted Spring `Definition` beans at startup.
It rejects duplicate ID/version pairs, scope changes between versions, unknown
prerequisites, and prerequisite cycles across registered versions. Tests
register synthetic definitions; production registers none unless the explicit
UUID-scoped First Practice Together pilot is enabled (see below). This keeps content
registration separate from progression persistence without adding an authoring
platform. A future validated definition loader can supply custom-character
content; registration is currently immutable for the process lifetime.

Bump the definition version when authored content, eligibility, resolution keys, or rewards change.
An in-progress attempt pins its definition version and resumes/completes through
that registered version, while new attempts use the latest version. Completed receipts retain their version and rewards; a new
version of the same ID does not award it again. Retain older definitions while attempts may be in progress; an unregistered
version still produces a definition mismatch rather than silently using new content. Keep IDs registered to support receipt
lookups and replays; definition retirement and per-event cancellation are deferred.

## Lifecycle and internal interface

`LOCKED` and `AVAILABLE` are derived from current state and prerequisites without
creating progress rows. `start` creates `IN_PROGRESS`; a valid `complete` changes
it to `COMPLETED`. Completion before start, conflicting attempts or resolutions,
and prerequisite bypass are rejected.

`CharacterEventService` provides:

- `list(character)` and `get(character,eventId)` for availability and receipts.
- `start(character,eventId,expectedEpoch,attemptId)` for an eligible attempt.
- `complete(character,eventId,expectedEpoch,attemptId,outcomeKey)` for resolution.

Every operation checks authenticated character ownership. The service accepts no
conversation, score, stage, status, reward, or arbitrary completion payload.
Starting and completing check authoritative state; completion also verifies the
registered resolution key and pinned definition version. A pending attempt may
remain visible after conditions change, but cannot resolve until its conditions
are satisfied again. A replay of an already committed resolution returns its
receipt without rechecking conditions changed by that resolution itself.

These remain internal engine methods. `CharacterEventGameplayService` validates
request identity, definition version, and registered choices before delegating to
the engine. It derives outcomes from server definitions; model text, client
completion claims, reward values, and target stages are not authoritative.
Topic-specific conditions and free-text interpretation are not implemented.

## Persistence and idempotency

Flyway V16 adds:

- `character_event_epochs`: one monotonic reset revision per character, created
  lazily on start or reset and retained across resets.
- `character_event_progress`: one current event attempt/completion per
  `(character_id,event_id)`, including definition version, epoch, globally unique
  attempt UUID, status, timestamps, selected resolution, and receipt version.

V17 adds nullable `choice_id` and `resolution` JSONB columns to the existing
progress table. The previous `outcome_key` already records the resolved outcome.
A gameplay completion atomically stores the chosen ID and a safe response snapshot,
including actual clamped score changes and the resulting relationship/version.
Retries and completed reads return that historical snapshot, even after later
manual state changes. Fetch the ordinary character state endpoint for the latest
state. Different choice IDs conflict even if they map to the same outcome.
V16 internal completions are retained without inventing choice history; gameplay
resolution of such a receipt returns `event_already_completed`.

No ledger foreign key references a conversation, message, or generation receipt.
Creating or deleting conversations leaves event progress and committed rewards
intact. Deleting the character cascades both event tables with its other state.

The caller retains the same attempt UUID and epoch for retries. Exact start
replays return the existing attempt or completion. Exact completion replays return
the committed receipt without applying rewards again. Another attempt UUID for an
existing event, a different committed resolution, or an attempt UUID reused by
another live event is rejected. Progress is once per event per reset epoch; there
are no repeatable events or failed-attempt branches yet.

## Relationship progression and transactions

Start, completion, manual state writes, and reset serialize on the existing owned
character row lock. Completion and relationship changes share one transaction;
a receipt failure rolls back the rewards and any promotion.

`CharacterStateService.applyEventProgression` is the validated relationship-only
operation. It checks current optimistic versions and stage, clamps resulting
scores to 0..100, and reuses `CharacterState.validate` and `transition`. A promotion
must advance exactly one stage and meet the existing target thresholds using the
resulting scores. Story outcomes cannot promote. Event outcomes preserve emotion
values, their decay timestamp, and evaluation settings; the relationship version
advances once per successful completion. Delayed LLM evaluation based on the old
relationship version becomes stale through the existing checks.

Manual stage editing remains the existing advanced management override. Stage
promotion is therefore not exclusively event-gated. Edits that preserve event
eligibility can be followed by completion against the latest state; incompatible
edits block completion. A racing manual save or reset with stale optimistic
versions fails instead of overwriting a committed result.

## Explicit reset

Character State Reset retains its existing defaults and preservation of characters,
conversations, memories, and evaluation checkpoints. It now also clears all event
progress and increments the durable epoch, in the same transaction as state reset.
Completed events become replayable after their conditions are met again.

Every start and completion carries its expected epoch. Requests from before reset
are rejected even if their progress row was deleted, a new attempt exists for the
same event, or the old UUID is presented again. Reset never deletes the epoch row;
subsequent resets continue increasing its revision. Character deletion ends the
owned character instance and removes its epoch with it.

## Installation and verification

Existing databases require the normal explicit, backed-up `upgrade-schema` and
`verify-schema` maintenance procedure in [the backend guide](README.md#explicit-installation-and-upgrades).
The current application schema is V20 (per-attempt event scenes; see [relationship milestones](#relationship-milestones-all-characters)), including default-disabled deterministic
conversation progression and contextual invitations. Normal HTTP startup rejects
older databases and does not migrate them. Previously applied migrations are unchanged.
See [conversation progression](CONVERSATION_PROGRESSION.md) for the shared reset
boundary, score updates and conservative control-revision invalidation.

With Java 25 and Docker, from `backend/`:

```sh
./mvnw --batch-mode --no-transfer-progress verify -Pintegration
```

`CharacterEventTest` covers definition validation and eligibility.
`CharacterEventIT` exercises real PostgreSQL lifecycle, isolation, concurrent
replays, reset races, manual-edit races, receipt rollback, reset rollback,
conversation independence, and character cleanup with provider calls disabled.
`CharacterEventMigrationIT` verifies a populated V15 upgrade and ledger constraints.
The existing state, security, installation, and packaged-startup tests remain
regression gates. All provider-dependent tests use fakes or local fixtures.

## Authenticated gameplay API

All paths start with `/api/v1/characters/{characterId}/events`. The character must
belong to the authenticated session. POST requests require its `X-CSRF-TOKEN`.
Unknown JSON fields are rejected, including forged rewards, stage, status, or
outcome IDs.

| Method | Suffix               | Response                                      |
| ------ | -------------------- | --------------------------------------------- |
| GET    | —                    | Array of event summaries                      |
| GET    | `/{eventId}`         | Metadata or resumable scene/completion detail |
| POST   | `/{eventId}/start`   | New or replayed attempt detail, HTTP 200      |
| POST   | `/{eventId}/choices` | Stable resolution receipt, HTTP 200           |

A summary contains `eventId`, `title`, `definitionVersion`, `epoch`, `status`,
`available`, `completed`, and nullable `attemptId`. It includes registered,
presented events applicable to the owned character, including locked events.
It omits scene content, choices, eligibility thresholds, and reward definitions.
An unknown or inapplicable event is not represented as locked.

Start request, retaining the same generated attempt UUID on retries:

```json
{
  "definitionVersion": 1,
  "epoch": 0,
  "attemptId": "11111111-1111-4111-8111-111111111111"
}
```

Started detail has this shape:

```json
{
  "event": {
    "eventId": "development-check-in",
    "title": "Development check-in",
    "definitionVersion": 1,
    "epoch": 0,
    "status": "IN_PROGRESS",
    "available": false,
    "completed": false,
    "attemptId": "11111111-1111-4111-8111-111111111111"
  },
  "introduction": "Choose a response to exercise the event flow.",
  "choices": [
    { "id": "continue", "text": "Continue together" },
    { "id": "reflect", "text": "Take a moment to reflect" }
  ],
  "resolution": null
}
```

GET detail before start returns `introduction: null` and an empty choices array,
even when available. After completion it returns an empty choices array and the
persisted `resolution`. This supports refresh/resume without creating an attempt.

Choice request:

```json
{
  "definitionVersion": 1,
  "epoch": 0,
  "attemptId": "11111111-1111-4111-8111-111111111111",
  "choiceId": "continue"
}
```

The receipt contains `characterId`, `eventId`, `title`, `definitionVersion`,
`epoch`, `attemptId`, `status: "COMPLETED"`, `choiceId`, `outcomeId`, optional
`narration`, actual `familiarityChange`/`trustChange`, `completedAt`, and a
`relationship` object with `familiarity`, `trust`, `stage`, `updatedAt`, and
`version`. Its values describe the committed resolution, not a later state read.

The attempt UUID, epoch, definition version, and choice identify a resolution;
no separate resolution request ID is needed. Exact completed replays remain valid
against the stored definition version even if the active definition later changes;
they never execute a new outcome. Unfinished obsolete definitions are rejected.

Errors use the existing `application/problem+json` envelope:

| HTTP | Code                        | Meaning                                                               |
| ---- | --------------------------- | --------------------------------------------------------------------- |
| 404  | `resource_not_found`        | Character missing or not owned; no ownership distinction is disclosed |
| 404  | `event_not_found`           | Event unknown, internal-only, or inapplicable                         |
| 409  | `event_locked`              | Unlock conditions are not satisfied now                               |
| 400  | `event_invalid_choice`      | Choice is unregistered for an active event                            |
| 409  | `event_stale_attempt`       | Epoch/attempt mismatch, missing start, or reused attempt identity     |
| 409  | `event_already_completed`   | Another start after completion, or a legacy internal completion       |
| 409  | `event_resolution_conflict` | Completed attempt selected a different choice                         |
| 409  | `event_definition_mismatch` | Requested/pinned/current versions are incompatible                    |
| 400  | `event_progression_invalid` | Resulting scores cannot support the registered promotion              |

Authentication, CSRF, malformed bodies, and validation retain existing codes.
A failed resolution leaves the active attempt and relationship unchanged.

## Development sample and registration policy

Production has no sample definitions by default. To exercise a fixture, explicitly
activate the `development` profile, opt in, and supply an exact owned character UUID:

```sh
java -jar target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --spring.profiles.active=development \
  --mortis.events.sample.enabled=true \
  --mortis.events.sample.character-id=CHARACTER_UUID
```

The fixture is disabled if the `production` profile is active, even alongside
`development`. Missing or invalid character UUID fails configuration when enabled.
The sample applies only to that UUID, never a display-name match. First create the
owned character normally, then restart with these explicit flags. Through existing
advanced state management, set Stranger with familiarity/trust at least 10/10.
Normal login and CSRF are still required for its gameplay APIs.

`development-check-in` has two successful choices: `continue` gives +2 familiarity
and +1 trust; `reflect` gives +1 familiarity and +2 trust. Both promote to
Acquaintance through existing validation. It is a development fixture, not a
production character story or an automatic trigger.

Code-based registration remains immutable per process. Production also offers the opt-in
[relationship milestones](#relationship-milestones-all-characters). Custom-character authoring
will need a validated, versioned definition loader and ownership policy; there is
no authoring endpoint or runtime definition editing.

## Gameplay verification and chat presentation

`CharacterEventApiIT` covers login/CSRF, ownership, scene disclosure, conflicting
choices, concurrent replay and receipt rollback. `CharacterEventChoiceMigrationIT`
checks that V16 progress survives V17 without fabricated choice receipts.

The Chat header dialog resumes attempts via GET detail, retains attempt and choice
identity through retries and reloads, and refreshes summaries and state after
completion. It renders authored narration and explicitly labelled dialogue outside
chat history. See [frontend integration details](../frontend/README.md#character-events-in-chat).

## First Practice Together pilot (Step 6A)

`first-practice-together`, current definition version **4** (versions **1/2/3** retained), is an authored introductory
`RELATIONSHIP_PROGRESSION` event. Its title is **第一次一起练琴 / First Practice
Together**. The authored English and Chinese scenes and three outcomes portray a short, patient
shared guitar practice. All three responses succeed without forced romance or a
failure branch. Pick a character whose established personality and musical setting
fit this scene; registration does not rewrite their personality or infer suitability
from their name. Version 2 has explicit narration and character-dialogue blocks in complete English
and Chinese bundles. Chinese is the authored fallback. Version 1 retains its exact
bilingual title and Chinese plain text. Content is authored, never model-generated.

Unlock requires exactly **STRANGER**, Familiarity **>=10**, Trust **>=5**, and the
configured character UUID. There are no prerequisite events. Scores alone never
start this event or change Stage. The player starts it from Character Events in a
character-bound conversation or accepts an eligible invitation, then selects a displayed choice.

| Choice ID      | Tone                                  | Outcome ID   | Familiarity | Trust | Promotion    |
| -------------- | ------------------------------------- | ------------ | ----------- | ----- | ------------ |
| `encourage`    | Supportive, practise at their pace    | `encouraged` | +1          | +2    | ACQUAINTANCE |
| `keep-time`    | Collaborative, count a slower beat    | `in-time`    | +2          | +1    | ACQUAINTANCE |
| `take-it-easy` | Casual, mistakes are part of practice | `easygoing`  | +1          | +1    | ACQUAINTANCE |

The existing server-owned choice mapping, score clamps and adjacent-stage validation
apply. Clients submit choice/attempt identity only. Exact retries return the stored
receipt; another choice conflicts and never repeats rewards. Completion is shared
across conversations and survives conversation deletion. Reset clears event progress,
returns scores to 0/0 Stranger, disables basic progression, and advances the epoch.
Old attempts cannot commit afterward. Once thresholds are satisfied again, a new
attempt in the new epoch can complete the event again.

### Enable for one selected character

First create/select the intended **owned character instance** normally and obtain
its full UUID from its character page URL or API. Do not use a display name. Restart
the backend with both explicit options (replace the placeholder):

```sh
java -jar target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --mortis.events.first-practice.enabled=true \
  --mortis.events.first-practice.character-id=CHARACTER_UUID
```

The flag is false/absent by default. Enabling with a missing, malformed or abbreviated
UUID fails configuration. A valid UUID that does not exist registers no playable
character until that exact instance exists; no character is created by registration.
The definition applies only to that UUID, including when other characters share its
name. Normal authentication, ownership and CSRF still apply. Unlike the development
sample, this authored pilot supports explicit deployment configuration without
requiring the development profile. It never enables the sample; the sample retains
its existing development-only and production-veto rules.

Disable by removing the enable flag or setting
`--mortis.events.first-practice.enabled=false`, then restart. Removing the definition
hides it and makes its gameplay endpoints unavailable; this does **not** undo rewards,
promotions or stored progress. Re-enable with the same UUID/ID/version to resume or
read its receipt. There is no hot reload or per-event cancellation. Do not retarget
an existing deployment casually: the prior character's progress remains stored but
is hidden while the definition targets another UUID.

Normal use can opt in to free basic progression and converse until both thresholds
are met, under the unchanged cooldown and rolling limits. Reset does not refill
those limits. Advanced manual score editing remains an explicit alternative.

### Isolated verification

Backend tests use disposable PostgreSQL, an injected clock and failing provider
fakes. They exercise real basic credits unlocking the actual pilot, every choice,
one-stage promotion, literal text, retries, ownership/UUID isolation, deletion,
reset and replay. The separate real-stack browser configuration seeds exactly one
synthetic UUID-scoped character inside the guarded temporary database:

```sh
# From the repository root, with Node 24/pnpm 10, Java 25 and Docker in PATH.
env -i PATH="$PATH" HOME="$HOME" JAVA_HOME="$JAVA_HOME" \
  pnpm --dir frontend exec playwright test --config playwright.pilot.config.ts
```

This configuration opts into the test-only `MORTIS_FULLSTACK_PILOT_EVENT=1` harness
flag. The UUID derives from the unique disposable run, the character belongs to its
synthetic bootstrap account, and JDBC fixture writes remain guarded by database
identity/provenance checks. The normal full-stack suite excludes this spec and
continues with an empty default catalog. Providers are local deterministic fakes;
no existing development database, personal character, or paid service is used.

Additional character-specific events should use separately reviewed, versioned
trusted definitions with explicit UUID eligibility and authored outcomes. There is
no user-editable event authoring interface.

## Structured authored content (Step 6B)

Presentation can now include an optional `sceneContent` and an `outcomeContent` map
keyed by the existing server-owned outcome IDs. These are presentation data only;
no content field chooses rewards, authorizes completion or changes progression.
The existing plain introduction/narration fields remain valid and are retained as
fallbacks for older clients. The development sample continues to use plain text.

A content bundle has this shape (illustrative, not an additional registered event):

```json
{
  "defaultLanguage": "zh-CN",
  "locales": {
    "zh-CN": {
      "title": "一起练习",
      "blocks": [
        { "type": "narration", "text": "对方翻开谱子。\n\n乐声停了下来。" },
        { "type": "dialogue", "speaker": "character", "text": "再来一次吗？" }
      ],
      "choices": { "encourage": "按你的速度再试一次。" }
    },
    "en": {
      "title": "Practice together",
      "blocks": [
        {
          "type": "narration",
          "text": "They open the sheet music.\n\nThe music stops."
        },
        { "type": "dialogue", "speaker": "character", "text": "Try again?" }
      ],
      "choices": { "encourage": "Let's try again at your pace." }
    }
  }
}
```

Only `narration` without a speaker and `dialogue` with `speaker: character` are
supported. Order and authored line breaks are preserved; punctuation never infers
block types or speakers. Strings are rendered literally, including HTML-looking
text. No HTML, Markdown execution, scripting or chat-expression parser is involved.
Each locale has 1–32 blocks, each text up to 4000 UTF-16 units and at most 8000 total;
titles are bounded to 160 and choice text to 500. Empty/NUL text, invalid types,
speakers, languages and incomplete choice maps are rejected. Supported authored
languages are currently `en` and `zh-CN`, with an explicit registered fallback.
Every scene locale must supply all choice IDs; outcome locales supply no choices.
Typed outcomes retain the scene's locale set and fallback language.

The additive gameplay fields are:

- Summaries: optional `titles` contains localized titles only, including while locked.
- Started/resumed detail: optional `content` contains the scene bundle.
- Locked/available detail: no content bundle, introduction or choices is disclosed.
- Completion receipts: optional `content` snapshots the selected outcome's complete
  language bundle in the existing JSONB `resolution`, alongside authoritative rewards.

The frontend chooses one complete bundle using the resolved UI language, then its
explicit fallback if unavailable. It switches titles, blocks and choices together;
UI translation keys never translate story text. Receipts contain the original
language variants, so switching UI language does not re-fetch, re-translate or
rewrite their authored results. Legacy receipts remain in their original language.
Narration reuses `character-narration`; dialogue reuses `character-bubble` (violet,
white text, existing 10px dialogue radius). Choice buttons retain their 6px radius.

### Version compatibility

The registry stores immutable `(event ID, definition version)` pairs and lists one
latest definition per ID. All versions of an ID retain the same character scope.
An existing progress row selects its pinned definition for eligibility, choices,
content and rewards. New attempts must request the latest advertised version;
clients cannot start an older version by submitting a stale version number.
Completed attempts still return their stored receipt before checking current
eligibility. No new version grants another completion in the same reset epoch.

Versions 1 and 2 differ in presentation. The three choice IDs,
outcome IDs, thresholds, rewards and promotion are identical. Old version 1
attempts resume/complete as plain text; version 1 JSON receipts without `content`
deserialize and replay unchanged. After reset, new attempts use version 4.

Do not remove archived definitions while unfinished attempts need them. Missing
archives retain the existing safe definition-mismatch behavior. Retirement and
cancellation tooling remain deferred. Definition registration still requires an
explicit enable flag and exact private character UUID.

### Discovery and invitations

The dismissible availability hint uses summary status and reset epoch. Suppression
is scoped by owner, character, event and epoch. View opens the list without starting
an attempt. See [discovery behavior and storage limitations](../frontend/README.md#character-event-availability-hints-step-6c).

Version 3 adds authored bilingual invitation metadata. Offers require separate,
default-off consent and explicit acceptance. See the [invitation guide](EVENT_INVITATIONS.md)
for trigger policy, V19 schema, API and retry behavior.

## Relationship milestones (all characters)

`RelationshipMilestoneEvents` registers three generic `RELATIONSHIP_PROGRESSION`
events with no character UUID, so every owned character, including user-created
ones, has a path through every stage. Authored bilingual text uses "对方 / they"
and never assumes a character's hobbies, appearance or gender. Unlock thresholds
are the shared `CharacterState.promotionMinimum` values.

| Event ID                 | Title                                  | Requires     | Minimum F/T | Promotes to  |
| ------------------------ | -------------------------------------- | ------------ | ----------- | ------------ |
| `milestone-acquaintance` | 聊着聊着 / Talking a While Longer      | STRANGER     | 10 / 5      | ACQUAINTANCE |
| `milestone-familiar`     | 一点小烦恼 / A Small Worry             | ACQUAINTANCE | 35 / 25     | FAMILIAR     |
| `milestone-close`        | 很少对人说的话 / Something Rarely Said | FAMILIAR     | 70 / 60     | CLOSE        |

Version 2 (current) uses three fixed choice **slots** in every milestone; each slot ID
is also its outcome ID, and rewards are set per event on the server:

| Slot         | Direction                         | Acquaintance F/T | Familiar F/T | Close F/T |
| ------------ | --------------------------------- | ---------------- | ------------ | --------- |
| `supportive` | Caring, attentive, gives room     | +1 / +2          | +1 / +3      | +2 / +4   |
| `playful`    | Light and humorous                | +2 / +1          | +3 / +1      | +3 / +2   |
| `honest`     | Candid, shares the player's own   | +2 / +2          | +2 / +2      | +3 / +3   |

Every version 2 attempt stores its own scene in `character_event_scenes` (V20),
keyed by attempt ID, when it starts. Retries, reads and the completion receipt use
that stored scene, so a scene never changes during an attempt. By default every
stored scene is the authored template (`source=TEMPLATE`, theme `template`), which
reuses the version 1 scenes with renamed choices plus one new Close choice.
The optional `language` (`en` or `zh-CN`, default `zh-CN`) on start records the UI
language for a newly stored scene and is ignored when the attempt already has one.
Without generation, a rejected start stores no scene. Reset deletes the character's
scenes with its event progress.

### Generated scenes (optional)

With `--mortis.events.generation.enabled=true` (`MORTIS_EVENTS_GENERATION_ENABLED`),
starting a brand-new version 2 attempt first writes a scene with the configured chat
provider's structured output, before the locking start transaction (see
[the design](GENERATED_EVENTS_DESIGN.md)):

1. A lock-free check confirms the attempt would start (available, matching epoch and
   version, no running attempt, no stored scene). Otherwise nothing is generated.
2. A theme is drawn from the server-owned deck in `EventThemes` (ten per milestone),
   weighted by the current mood and skipping the character's last five themes.
3. The model receives the stage, mood, theme, slot directions and the character's
   name, description, personality and system prompt as untrusted data, in the start
   `language` only. Long-term memories and lore are not sent.
4. `GeneratedScene` rebuilds the output into authored-content records: exact shape and
   slots, bounded lengths and block counts, distinct choices, no markup, links,
   expression markers, control characters or progression vocabulary. The scene is
   stored with `source=GENERATED`, its theme and the model's per-slot `recall`.
5. Any failure stores the template instead, with a `failure` code: `timeout`,
   `provider`, `invalid.<rule>`, `daily-limit`, `busy` or `no-theme`. The event is
   always playable, and the start transaction then rechecks everything as usual. A
   scene left by a start that is then rejected is removed after 24 hours.

Choices are always the fixed slot IDs, so rewards, eligibility and promotions never
depend on model text. Model-written `recall` is stored but not yet used: generated
scenes are left out of **Verified shared experiences**.

| Property                                   | Default | Notes                                    |
| ------------------------------------------ | ------- | ---------------------------------------- |
| `mortis.events.generation.enabled`         | `false` | Requires milestones; otherwise templates |
| `mortis.events.generation.timeout-seconds` | `20`    | 5–60, capped by the provider timeout     |
| `mortis.events.generation.daily-limit`     | `10`    | Provider calls per user per rolling 24 h |

The daily limit and the cap of four concurrent generations are kept in memory, like
chat permits, so a restart clears them. `EventThemesTest`, `GeneratedSceneTest`,
`EventSceneGeneratorTest` and `EventSceneGenerationIT` cover theme selection,
validation, limits, timeouts, fallbacks, retries, receipts and reset.

Version 1 (choices `linger`/`next-time`/`ask-back`, `listen`/`share-own`/`lighten`,
`stay`/`thank`/`honest`) stays registered so in-progress attempts and receipts keep
working; new attempts use version 2. Both versions have fixed recall summaries for
**Verified shared experiences**. A version 2 summary is used only when the attempt's
stored scene is a template, so text from any other scene is never recalled as fact.
Milestones have no invitation metadata; they are found through the availability hint
and the Character Events list.

Enable with `--mortis.events.milestones.enabled=true` (or
`MORTIS_EVENTS_MILESTONES_ENABLED=true`); the flag is absent by default. A
character-scoped progression event for the same required stage replaces the generic
milestone for that character: with the First Practice Together pilot enabled, its
character uses the pilot instead of `milestone-acquaintance` and still receives the
Familiar and Close milestones. Disabling the flag hides milestones without undoing
rewards, promotions or receipts.

## First-event pacing (Step 6G)

The shared `CharacterState.promotionMinimum` now sets Acquaintance to Familiarity
10 / Trust 5. Version 4 of First Practice Together uses that same rule; versions
1–3 retain their original 10/10 eligibility for pinned attempts. All authored
scenes, choices, rewards and invitation metadata are unchanged. Historical receipts
are replayed unchanged, and no attempts or saved scores are migrated. Manual stage
management now permits adjacent promotion at 10/5; older event attempts still
require their own 10/10 gate at resolution. Familiar remains 35/25 and Close 70/60.

From zero scores, ten eligible credits yield 10/5 without changing Stage or starting
an event. With the unchanged 120-second cooldown, the theoretical earliest unlock
is 18 minutes from the first credited completion, within the 12-credit rolling
24-hour limit. Rejected interactions and worker/provider delays extend this time.
No database migration, scoring change or new consent is introduced.

Deployment note: an unaccepted v3 invitation may become stale when availability
advertises v4. It cannot silently start an older version; manual Sparkles access
can start v4, and existing invitation cooldown history remains intact. Accepted
v3 invitations and their pinned attempts/receipts continue using registered v3.

The backend pacing test earns all ten credits from zero with an injected clock.
The disposable pilot starts at 9/5 and verifies unlock with one fake chat request
and zero additional embeddings. See the isolated verification command above.

## Verified shared experiences in ordinary chat

At the start of a character-bound generation, `CharacterEventMemoryResolver` reads
the authenticated owner's character under the same transaction and character
lock used to capture relationship state. It reads the progress table once.
The character ID, event ID, pinned definition version, epoch, attempt ID,
completed status, selected choice and outcome must agree with the JSON receipt.
The receipt's completion timestamp must match the progress timestamp. The epoch
must also match the current reset revision (zero before the first reset).

First Practice Together v1–v4 share the following authored facts. The mapping
pins those four historical versions independently of current event registration,
so disabling invitations or retiring the playable pilot preserves verified recall.

| Stored choice  | Stored outcome | Detail available for recall                                               |
| -------------- | -------------- | ------------------------------------------------------------------------- |
| `encourage`    | `encouraged`   | The player encouraged another try at the character's pace.                |
| `keep-time`    | `in-time`      | The player counted the beat through a chord change.                       |
| `take-it-easy` | `easygoing`    | The player reassured the character about missed notes and they played on. |

V1 plain-text receipts and later receipts with localized outcome snapshots use
the same identity checks. The resolver omits engine-only V16 completions,
unknown versions or choice/outcome pairs, and incomplete or inconsistent
receipts. Prompt text comes entirely from the authored summary mapping. The
stored title, scene, dialogue, reward values and narration are never interpolated.

The optional **Verified shared experiences** section follows persona and state.
It holds up to three whole summaries and 512 characters including its heading.
Completions sort newest first with event ID as the tie-breaker. The application
prompt permits occasional relevant recall and reserves completed-event status
for this section. Editable memories, summaries and chat history keep their own
roles and lifecycles. The event memory creates no transcript or editable memory
record. Deleting a conversation preserves it. Reset removes it from subsequent
generation contexts; completing a different choice in the new epoch yields the
new fact. A stream already underway uses the snapshot taken at its start.
