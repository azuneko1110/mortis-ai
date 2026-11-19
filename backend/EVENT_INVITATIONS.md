# Contextual character event invitations (Step 6D)

Invitations are authored gameplay affordances outside the chat transcript. They use
existing event eligibility, reset epochs, typed localized content and event-start
validation. They never generate a chat message, choice, scene or reward. No new
LLM, evaluator or embedding requests are made.

## Explicit consent and pilot setup

`GET /api/v1/characters/{id}/state` returns
`settings.naturalEventInvitationsEnabled`, default **false** even when no settings
row exists. The existing owner/CSRF-protected, atomic versioned State PUT accepts
this optional Boolean alongside the current relationship/emotion/settings versions.
Omitting it preserves consent for older clients. The dashboard edits a draft and
persists only through Save; failed saves retain the draft. Refresh reads saved state.

This is separate from `basicProgressionEnabled` and from evaluation mode. OFF,
MANUAL and LLM_ASSISTED neither grant nor revoke invitation consent. With explicit
invitation consent, any of these modes can invite. This preference grants no paid
provider permission. Reset disables both saved preferences. Disabling invitations
preserves relationship values and manual event availability.

The pilot registration still requires these exact existing flags:

```sh
java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --mortis.events.first-practice.enabled=true \
  --mortis.events.first-practice.character-id=DISPOSABLE_OWNED_CHARACTER_UUID
```

Use a disposable character and isolated database. There is no display-name match,
implicit sample registration or automatic opt-in. Unlike the separate
`development-check-in` fixture, this explicit UUID-scoped pilot does not require a
Spring development profile. Keep the pilot disabled unless intentionally configured.

First Practice Together requires stage STRANGER, Familiarity >=10 and Trust
>=5 for new version 4 attempts, and has no prerequisite event. Version **3** adds optional invitation metadata;
its scene, choices, outcomes, thresholds and promotion match version 2. Versions
1 and 2 remain registered unchanged for pinned attempts and historical receipts.
New attempts use version 4; an old active/completed event prevents another invite.

## Trigger and timing policy

`EventInvitationPolicy` centralizes bounds and injectable-clock timing:

- Inspect only the latest successfully completed, owned, character-bound **user**
  turn, from `GenerationStore`'s authoritative completion transaction.
- Capture consent, settings version and reset epoch at original generation begin.
  Require the same boundary at completion and offering. Enabling mid-generation,
  disable/re-enable, Reset or a full State Save cannot backfill older context.
- Normalize the first 2048 Unicode code points using NFKC, lowercase, format-character
  removal and whitespace collapse. Require at least 12 letters and both a topic
  and an activity from the immutable definition. The pilot topics are `guitar` or
  `吉他`; activities include practice/practise/practicing/practising, play/playing,
  rhythm, chord, 练琴, 练习, 节奏, 一起弹 and 一起练. English terms use word boundaries.
- Failed/cancelled attempts do not complete a source. Imported/manual messages do
  not enter this hook. Duplicate generation completions/replays retain one source.
  A newer irrelevant successful turn supersedes older matching context.
- The worker polls every second, processes at most 16 character-locked units per
  tick, skips active generations and waits for that source's pending/running basic
  progression. It then uses authoritative AVAILABLE status, regardless of whether
  scoring credited the turn. No IN_PROGRESS event may coexist with a new offer.
- At most **one new offer per character per rolling 24 hours**, across all events,
  conversations and devices. An offer expires after 24 hours. Dismissing suppresses
  that event for **24 hours from dismissal**, which can extend beyond the original
  offer window. Limits remain across Reset; a new epoch does not bypass throttling.
- Blocked candidates are consumed, not banked. A new relevant successful turn is
  needed after a cooldown, settings change or reset. Existing offers are rechecked
  on reads and acceptance, including current latest context and eligibility.

Keyword participation is not semantic interest detection. Negation, quotations,
sarcasm and copied instructions can match; synonyms, late terms beyond the bound,
short responses and mixed phrasing can miss. Chat instructions never authorize
starting an event. Only a subsequent explicit Accept starts gameplay.

## Persistence, ownership and reset

V19 adds `character_state_settings.natural_event_invitations_enabled` and:

- `character_event_invitation_turns`: original generation UUID, owner/character,
  consent boundary, completion sequence/time, matched event/version pairs and
  processing status. Even opted-out completed turns retain a context marker so an
  older context cannot win. No full user or assistant text is copied.
- `character_event_invitations`: owned character, event/version, epoch/settings
  boundary, source identity, server-assigned attempt UUID, immutable authored content
  snapshot, timestamps and OFFERED/ACCEPTED/DISMISSED/EXPIRED status.

The source UUID and partial active-offer index prevent duplicate offers. These rows
reference the owned character, **not** conversations, messages or generation history;
conversation deletion does not erase limits, offers or accepted progress. Character
removal cascades derived rows. Metadata/history lasts for the character lifetime;
retention compaction is deferred. Reset expires offers, advances the existing event
epoch, clears event progress and disables consent, while retaining rate history.
Old invitation acceptance cannot cross an epoch. No private transcript or trigger
rules are included in the public offer DTO.

Character-first locking serializes completion, offering, State Save, Reset, event
start and acceptance. Background work checks the recorded owner's ACTIVE account
and uses owned event eligibility without impersonating an HTTP session.

## API and retry behavior

All paths below are under `/api/v1/characters/{id}/events/invitations` and enforce
ownership. Writes require existing CSRF protection and an empty JSON object `{}`;
client-supplied rewards, availability, attempt UUIDs or trigger results are rejected.

| Operation | Result |
| --- | --- |
| `GET /` | `{ "invitation": null }` or the current valid OFFERED snapshot |
| `POST /{invitationId}/accept` | Existing authoritative event `Detail` |
| `POST /{invitationId}/dismiss` | DISMISSED snapshot; no gameplay mutation |

Offers expose ID, character ID, event ID/version, epoch, server-assigned attempt ID,
status, localized typed `content`, offered time and expiry. Acceptance rechecks
availability and running/incompatible operations, then calls the **existing**
`CharacterEventGameplayService.start` with the offer's fixed attempt identity.
Concurrent/repeated accepts converge on that attempt. ACCEPTED retries return its
current detail/result, including after completion, but never cross Reset.
Expired, disabled, incompatible or obsolete operations return 409
`event_invitation_stale`; foreign/missing resources return 404. Repeated dismissal
is idempotent and never extends the original dismissal timestamp.

The BFF composes summary and pending-offer reads into the existing catalog resource;
discovery and the dialog share its reader/invalidation. Accept preserves the offer
ID plus existing event/version/epoch/attempt identity in the existing sessionStorage
operation slot **before** POST. An uncertain response is reconciled using the
existing event detail GET and identical attempt UUID; retry never invents another
start. A pending unrelated operation takes precedence over a new invitation.
Dismiss retries use the same offer ID and reconcile with an authoritative catalog
read; no gameplay or scoring action follows.

The invitation occupies the existing card slot above the composer and takes
priority over Step 6C. Its generic hint identity is recorded as already presented
for that owner/character/event/epoch, preventing a redundant generic notice after
postponement. Other generic events and Sparkles manual access remain available;
this local presentation metadata never changes gameplay or server suppression.
The invitation hides while generating, loading history or viewing the event dialog.
It never steals focus on discovery or modifies composer drafts. Narration/dialogue
reuse the typed Step 6B renderer and locale fallback; generic labels are translated.

## Schema and isolated verification

Normal startup validates schema **V19** and never automatically migrates an existing
database. V1–V18 are unchanged. For an operator-authorized target, follow the full
[stopped-writer, verified-backup procedure](README.md#explicit-installation-and-upgrades),
then explicitly run these commands with that target's isolated environment:

```sh
java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=upgrade-schema --confirm-database=HOST:PORT/DATABASE --acknowledge-backup=true
java -jar backend/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar \
  --installation-command=verify-schema --confirm-database=HOST:PORT/DATABASE
```

Upgrade adds two empty tables and a false-default column without changing scores,
modes, settings versions or historical event receipts. It does not enable invites.
No personal development database was used for this implementation's tests.

With Java 25, Node 24, pnpm and Docker:

```sh
cd backend
./mvnw clean verify -Pintegration
cd ../frontend
pnpm typecheck
pnpm lint
pnpm i18n:check
pnpm test
pnpm exec playwright test
pnpm exec playwright test --config playwright.pilot.config.ts
```

Backend tests use fake providers, injected time and disposable PostgreSQL. Browser
fixtures inject explicit server offers rather than duplicating backend detection.
The guarded real-stack pilot provisions its own PostgreSQL, runs explicit
installation/upgrade/verification, uses the fake local provider, tests a real
completed guitar turn → progression unlock → invitation → Accept → existing
choices → persistent outcome, plus reload, cross-conversation deletion, Reset,
ownership, CSRF and exact provider/embedding counts. It cleans its own resources.

The post-turn UI uses finite reconciliation (immediate, +1.5s, +2.5s) when either
basic progression is effective **or** invitations are enabled. A worker delayed
beyond that window or changes on another device may require reopening Sparkles or
reloading; there is no push subscription. Server validation remains authoritative.

Next milestone: review the authored trigger/decline experience and add a small
curated second scenario with deterministic tests. AI-generated introductions,
semantic triggers, transcript integration and free-text choices remain deferred.

## Implementation map and actual verification (2026-11-19)

Files added:

- Backend `characterevent/EventInvitationPolicy.java`, `EventInvitationService.java`,
  `EventInvitationWorker.java`, `EventInvitationController.java`.
- `src/main/resources/db/migration/V19__add_contextual_event_invitations.sql`.
- Backend `EventInvitationIT`, `EventInvitationMigrationIT`,
  `characterevent/EventInvitationPolicyTest`.
- Frontend `features/character-state/NaturalInvitationSettings.tsx`,
  `tests/event-invitations.test.mjs`, `tests/e2e/event-invitations.spec.ts`.
- This guide.

Existing components/contracts updated:

- Backend `CharacterEvent`, `CharacterEventService`, `FirstPracticeCharacterEvent`,
  `EventProblem`, `CharacterState`, `CharacterStateService`, `GenerationStore`, and
  `InstallationCommand` (schema gate 19).
- Frontend `CharacterEventDiscovery`, `CharacterEventEntry`, `CharacterEventHint`,
  `useCharacterEvents`, event `model`, `summaryReader`, `hintSuppression`,
  `CharacterStateDashboard`, state `model`/`progressionRefresh`, `ChatPanel`,
  `character-events.server`, API error types, state/event resource routes and both
  locale dictionaries.
- Test fixture cleanup lists now include the independent tables. Older migration
  tests explicitly pin their original migration boundary; startup tests reject
  V18. First Practice tests expect latest version 4 while retaining old archives.
  Frontend State tests, in-memory backend fixture and real-stack pilot were extended.
- Backend README, Character Events guide and frontend README link the new behavior
  and current schema requirements.

| Check | Actual result |
| --- | --- |
| Java 25 `./mvnw clean verify -Pintegration` | 263 unit + 219 integration tests passed; no skipped tests |
| Final focused backend rerun, including manual message exclusion and recovery lock order | 3 policy + 29 integration tests passed (20 invitation, 7 generation, 1 migration, 1 startup) |
| `pnpm test` | 316 tests passed |
| `pnpm exec playwright test` | 259 Chromium tests passed |
| Final focused invitation browser rerun, including keyboard postponement | 6 tests passed |
| `pnpm exec playwright test --config playwright.pilot.config.ts` | 1 isolated real-stack pilot passed |
| Typecheck, ESLint, translation structure, Prettier, `git diff --check` | Passed |

Backend cases cover consent/defaults and all modes, owner/CSRF/forged-field rejection,
locked/available/irrelevant contexts, failed/cancelled/manual sources, original
receipt replay and duplicate completion, latest-context supersession, settings
boundaries, basic-worker ordering, independent reward credit, cooldown/expiry,
cross-conversation suppression, idempotent dismissal, concurrent/HTTP acceptance,
accepted completion replay, conflicting manual starts, archived v2 completion,
character cleanup, conversation deletion and Reset fencing.

Browser cases cover saved versus draft consent, OFF independence and Reset,
authored bilingual rendering, shared-card priority, no automatic start, fixed-ID
acceptance, uncertain-commit reconciliation, server dismissal with fresh browser
storage, retained manual access/scores, streaming visibility, preserved action-time
composer drafts, keyboard focus, 44px targets and 6px buttons. Desktop 1440px and
mobile 320px screenshots were inspected: narration/dialogue/buttons fit above the
composer without horizontal overflow. The real-stack pilot proves the source hook,
asynchronous offer and existing gameplay integration, exactly one fake normal-chat
provider request, and zero additional embeddings.

All PostgreSQL instances used were disposable. Existing personal database state,
production data and paid providers were not accessed. No migration was run against
the personal development database. No production event registration was enabled.

Remaining limitations are deliberate: keyword matches cannot understand intent;
finite polling can require manual refresh after a delayed worker; invitation
metadata has character-lifetime retention; and only the explicitly configured pilot
has invitation authoring. No semantic, AI-generated or transcript-integrated event
introductions were implemented. The recommended next milestone remains authored
scenario/trigger usability review before considering a separately scoped AI design.

Step 6G retains invitation version 3 as an archive and adds version 4 with the
shared 10/5 introductory gate. Versions 1–3 still require 10/10; invitation
content, timing, matching and idempotency are unchanged. See the Character Events
guide for compatibility and pacing details.
