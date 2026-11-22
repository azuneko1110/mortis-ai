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

> =5 for new version 4 attempts, and has no prerequisite event. Version **3** adds optional invitation metadata;
> its scene, choices, outcomes, thresholds and promotion match version 2. Versions
> 1 and 2 remain registered unchanged for pinned attempts and historical receipts.
> New attempts use version 4; an old active/completed event prevents another invite.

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

| Operation                      | Result                                                         |
| ------------------------------ | -------------------------------------------------------------- |
| `GET /`                        | `{ "invitation": null }` or the current valid OFFERED snapshot |
| `POST /{invitationId}/accept`  | Existing authoritative event `Detail`                          |
| `POST /{invitationId}/dismiss` | DISMISSED snapshot; no gameplay mutation                       |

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
priority over the generic availability hint. Its generic hint identity is recorded as already presented
for that owner/character/event/epoch, preventing a redundant generic notice after
postponement. Other generic events and Sparkles manual access remain available;
this local presentation metadata never changes gameplay or server suppression.
The invitation hides while generating, loading history or viewing the event dialog.
It never steals focus on discovery or modifies composer drafts. Narration/dialogue
reuse the typed event renderer and locale fallback; generic labels are translated.

## Schema and isolated verification

Normal startup validates schema **V19** and never automatically migrates an existing
database. V1–V18 are unchanged. For an operator-authorized target, follow the full
[stopped-writer, verified-backup procedure](README.md#explicit-installation-and-upgrades) before upgrading and verifying the target.

Upgrade adds two empty tables and a false-default column without changing scores,
modes, settings versions or historical event receipts. It does not enable invites.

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

Only the explicitly registered pilot has authored invitation metadata. Keyword
matching cannot establish user intent. Introductions and choices are authored;
offers have no semantic trigger or transcript integration.

Version 4 uses the 10/5 introductory gate. Archived versions 1–3 retain 10/10
eligibility for pinned attempts. See [event version compatibility](CHARACTER_EVENTS.md#version-compatibility)
for receipts, version selection and replay.
