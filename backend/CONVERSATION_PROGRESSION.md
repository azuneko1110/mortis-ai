# Character relationship state and conversation progression

## Relationship state persistence and lifecycle

Familiarity, Trust, stage, mood, settings and progression history
belong to the authenticated owner’s character. All conversations associated with
that character share this state. The [state service](src/main/java/com/mortisai/characterstate/CharacterStateService.java)
checks ownership through `OwnerAccess.character`. The [state tables](src/main/resources/db/migration/V6__add_character_state.sql)
are keyed by `character_id`, with ownership inherited from `characters.owner_id`.
The [ownership constraints](src/main/resources/db/ownership-finalization/V13__finalize_ownership.sql)
require an associated conversation to have the same owner.
Missing rows yield defaults on read and are initialized on mutation. Effective mood
can decay on read without changing the stored emotion, version or timestamp.

- **Create a character.** `POST /characters` accepts an optional
  `initialRelationship` (`stage`, `familiarity`, `trust`, `affection`), saved in
  the creating transaction. It may start at any stage whose minimum scores are
  met; romance and basic progression stay off. Without it the character starts as
  a Stranger at 0. `PUT` rejects the field, and copies of public characters always
  start from zero.
- **Start a conversation.** Generation reads the character’s current state, even
  when every previous conversation has been deleted.
- **[Delete a conversation](src/main/java/com/mortisai/conversation/ConversationService.java).** Its messages and generation receipts are removed.
  Source-turn reservations linked to those receipts also disappear. Completed
  evaluations and their applied changes survive. Deletion leaves the character’s
  state rows, versions and timestamps intact, along with queued progression work
  and credited turns. The worker can finish eligible work
  from derived facts after deletion.
- **Reset character state.** The owner supplies the current relationship, emotion
  and settings versions. One transaction advances all three versions and restores
  Familiarity/Trust to 0/0, stage to STRANGER, mood/intensity to NEUTRAL/0 and
  evaluation mode to MANUAL. It disables basic progression and advances the reset
  revision (stored in `character_event_epochs`, a name kept from the removed event
  feature), so work captured before the reset cannot earn credit. Trust pairing
  starts over. Rolling credit limits, cooldown and recent repetition history still
  apply.
  The character, chats, memories, evaluation checkpoints and progression receipts
  survive. An in-flight generation retains its original scope, so it cannot restore
  pre-reset scores even if its reply completes later.
- **Delete the character.** Its relationship, emotion, settings, memories,
  evaluations, progression controls, ledger and reset revision cascade. Conversations detach
  from the character and keep their message history.

## Ways relationship state can change

| Mechanism               | Trigger and effect                                                                                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Mechanism               | Trigger and effect                                                                                                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Manual adjustment       | The owner saves a versioned state edit. Scores, mood and stage changes are validated, including stage-transition rules.                                                                  |
| Basic progression       | With separate owner opt-in, eligible completed turns can earn Familiarity and Trust under deterministic rules. Scoring runs without a provider call and preserves mood. OFF pauses it. |
| LLM-assisted evaluation | In saved LLM_ASSISTED mode, a paid evaluation starts after a completed turn once three new completed turns exist; the owner can also request one. A validated proposal may adjust scores and mood. Mood follows the turns' emotional tone, grounded in one exact quote, at most 40 intensity per evaluation. |

After a basic-progression credit or an applied LLM-assisted proposal, the stage
advances one step when the new scores meet the next stage's minimum (10/5
Acquaintance, 35/25 Familiar, 70/60 Close; see `CharacterState.promoted`).
Automatic changes never demote and never skip a stage, so scores far above several
minimums promote one stage per change. Manual edits keep explicit control and
follow the same minimums through `CharacterState.transition`.

## How state shapes dialogue

Every generation for a character appends `CharacterState.context` to the
developer prompt. The context has three layers:

- **Stage** sets the upper bound on closeness, with concrete cues per stage (for
  example, polite address as a Stranger, small talk as an Acquaintance, casual
  address or gentle teasing when Familiar, and care about things the user shared
  before when Close).
- **Familiarity band** (low <25, moderate 25–59, high ≥60) tunes conversational
  ease within that stage.
- **Trust band** (same boundaries) independently tunes willingness to confide.

Bands only adjust tone inside the recorded stage; they never change or exceed it.
So an Acquaintance at 80/10 chats easily but deflects personal questions, while
one at 10/80 sounds stiffer yet may share a real worry. The persona's own voice
takes precedence: a reserved character shows closeness subtly.

## Romance track

An opt-in fictional romance track lives on the relationship row, so the
relationship version guards it. It is off by default for every character.

| Field         | Values                                                         |
| ------------- | -------------------------------------------------------------- |
| `enabled`     | Owner opt-in; disabling always clears the status to `NONE`     |
| `disposition` | `OPEN`, `SLOW` (default) or `NEVER` (friends only)             |
| `affection`   | 0–100, separate from Familiarity and Trust                     |
| `status`      | `NONE`, `INTERESTED` (feelings developing) or `DATING`         |

- **Growth.** With romance and basic progression enabled, each credited
  interaction adds 1 affection once the (promoted) stage is at least FAMILIAR.
  The ledger records it in `affection_change`. A `NEVER` character stops at 40.
  No provider call is involved.
- **Status.** `CharacterState.romanceStatus` derives `INTERESTED` from
  enabled romance, a non-`NEVER` disposition, stage FAMILIAR or above, and
  affection of at least 30; it falls back to `NONE` when those stop holding,
  including after manual edits. `DATING` comes only from an accepted
  confession and is never derived; disabling romance or choosing `NEVER` ends it
  and keeps the affection value.
- **Dialogue.** With romance disabled, the prompt keeps the rule that closeness
  never implies romance. When enabled, it states disposition, affection and
  status: `INTERESTED` shows feelings subtly without confessing, and a user
  confession gets an open answer that never starts a relationship. Every
  romance prompt forbids jealousy, possessiveness, exclusivity demands, guilt
  about absence and discouraging real-life relationships.
- **API.** `GET/PUT /characters/{id}/state` return `romance`; PUT accepts
  optional `romanceEnabled`, `romanceDisposition` and `affection`, and an omitted
  field preserves the saved value. Status is read-only.
- **Confession.** A generation request with `confession: true` is decided in
  `GenerationStore.begin`, before the user message is saved, by
  `CharacterState.confessionOutcome` from saved values only:

  | Outcome   | Condition                                                               |
  | --------- | ----------------------------------------------------------------------- |
  | `ACCEPT`  | Stage CLOSE and affection ≥ 60 (`OPEN`) or ≥ 75 (`SLOW`)               |
  | `NOT_YET` | Not accepted, stage ≥ FAMILIAR and affection within 20 of the threshold |
  | `DECLINE` | Otherwise, and always for `NEVER`                                       |

  The outcome is stored in `character_romance_events`, keyed by the generation
  request, and added to that turn's prompt as a one-time directive. `ACCEPT`
  sets `DATING` at once (advancing the relationship version). Other outcomes
  change no values but start a 72-hour cooldown, reported as
  `romance.confessionAvailableAt` while it runs. A retry of the same request
  reuses the stored outcome whatever flag it sends. A confession is refused
  with `validation` (and no message is saved) without romance, while dating,
  during the cooldown, or outside a character chat. If the reply then fails,
  the decided outcome stands.
- **Break-up.** `POST /characters/{id}/state/romance/end` with the current
  versions ends `DATING`: status `NONE`, affection lowered to at most 20 so
  feelings must grow again. It records a `BREAKUP` event.
- **Expression style.** `romance.style` (`AUTO`, `TSUNDERE`, `DIRECT`,
  `RESERVED`, `CLINGY`; PUT field `romanceStyle`) shapes how feelings show;
  `AUTO` follows the personality description. While `INTERESTED`, at most a
  faint, hidden pang of jealousy fits. While `DATING`, occasional light
  jealousy, playful sulking, wanting attention or missing the user fit,
  brief and quickly made up; affection (below 60 / 60–79 / 80+) tunes how
  openly, and the current mood can add a cue (seeking comfort when sad or
  worried, a short sulk when frustrated). The prompt still forbids control:
  criticizing the user's real-life relationships, demanding loyalty, guilt
  about time away, threats or lasting silent treatment. Physical affection
  stays tender and anything sexual fades to black.
- **Reset.** Resetting character state zeroes affection, disables romance,
  deletes romance events (clearing the cooldown) and keeps the disposition
  and style.

## Enablement and scope

`character_progression_controls.basic_enabled` defaults to false, including for
new characters. Absence of a controls row also means disabled. Authenticated owners
read and save the preference through the existing `GET/PUT
/api/v1/characters/{id}/state` API. GET and successful PUT return settings:

```json
{
  "mode": "MANUAL",
  "version": 1,
  "basicProgressionEnabled": true,
  "basicProgressionEffective": true
}
```

PUT adds the optional boolean `basicProgressionEnabled` alongside the existing
scores, emotion, mode and all three expected versions. Omission preserves the
preference for older clients. The dashboard always supplies it. Ownership, CSRF,
validation and optimistic conflict checks apply to the entire atomic transaction;
a 409 changes neither preference nor scores. No internal revisions, epochs,
reward deltas or worker controls are accepted or exposed.

Every successful state save advances the existing control revision and invalidates
older pending/claimed work before writing consent under the same character lock.
A generation captures eligibility at its original start: enabling during generation,
re-enabling later, or replaying old completions cannot backfill rewards. Disabling
preserves earned scores and event history. Reading/saving settings never scores a
turn or calls a provider. Reset disables the preference atomically.

`OFF` vetoes basic progression while preserving the saved preference. The effective
field equals saved consent AND mode != OFF. `MANUAL` and `LLM_ASSISTED` permit basic
progression only with separate consent. LLM evaluation still requires an explicit
request in saved `LLM_ASSISTED` mode. There is no recurring paid consent or scheduling.

Scope is an owned character, shared across all its conversations. The durable
worker validates the owner recorded in the ledger against the current character
and ACTIVE account. It does not save cookies/session principals, impersonate a
user, or require a live browser session to finish previously authorized basic work.
HTTP generation and state operations retain existing session/owner/CSRF protection.

## Policy and tuning

All constants live in `ConversationProgressionPolicy`; this implementation is
policy version 2. Scores are fictional gameplay values, not judgments about the
user's sincerity, respect, kindness, or psychological state.

| Parameter                | Implemented value                                                              |
| ------------------------ | ------------------------------------------------------------------------------ |
| Familiarity              | +1 per credited interaction, clamped to 100                                    |
| Trust                    | +1 for each of the first 20 credits in the reset epoch, then every second credit |
| Cooldown                 | 60 seconds between credited completions, per character                         |
| Rolling budget           | 20 credited interactions per rolling 24 hours, across conversations and resets |
| Maximum basic growth     | +20 Familiarity / +20 Trust per rolling 24 hours (+10 Trust after the early phase) |
| Participation            | At least 12 Unicode letters, with 5 distinct letters, on both sides            |
| Normalized input bound   | First 512 letters per message                                                  |
| Repetition history       | Latest 50 relevant earlier candidates, within 7 days                           |
| Near-duplicate threshold | Jaccard similarity >=0.80 on bounded keyed character trigrams                  |
| Derived representation   | HMAC-SHA256 digest and at most 64 keyed shingle digests                        |

Pacing at the full daily budget: Acquaintance after 10 credits (first session),
Familiar after 35 credits (about two days) and Close after 100 credits (about five
days). Early trust moves quickly so first impressions are felt; the later every-other
credit rate keeps Close earned. Policy version 1 used +1 Trust per two credits, a
120-second cooldown and 12 credits per day (about ten days to Close). Work captured
under version 1 becomes STALE with reason POLICY_CHANGED.

Normalization uses NFKC and root-locale lowercase, retaining letters across scripts.
Whitespace, punctuation, formatting/ignorable characters, and digits do not create
novelty. English and Chinese work without ASCII word-count assumptions. Trivial
acknowledgement/greeting combinations and obvious repeating character motifs are
rejected. Longer messages never receive larger rewards. These are intentionally
limited heuristics: creative paraphrases can still farm slowly, and numerical,
short, or repetitive legitimate exchanges may receive no credit.
Near-duplicate similarity compares the retained shingle samples, rather than the
full texts. Above 64 unique trigrams, the character's HMAC key determines the
retained sample, so a borderline pair can fall on either side of the 0.80 threshold
for different characters. Tests that require unconditional near-duplicate rejection
use complete shingle sets below that cap and verify multiple fixed keys.

Pairing counts credited interactions, not applied Familiarity deltas. Trust can
therefore increase after Familiarity reaches 100. A credited zero-delta result at
both score caps is recorded without unnecessarily advancing relationship version.
Cooldown/limit skips are terminal, never saved up as deferred rewards. Participation-
qualified skipped candidates still help detect subsequent repetition.

Cooldown and source-window limits use the immutable persisted assistant completion
timestamp, never a client timestamp. Work is processed in completed-sequence order
per character, so a backlog cannot move fast exchanges into later earning windows.
An additional 12-credit rolling application-time budget prevents a multi-day worker
backlog from applying more than 20 credits within 24 hours. Work that
exceeds either budget is terminally skipped rather than banked for later.
Clock regressions relative to the last credited completion receive no credit.

Adjust constants deliberately and bump policy version when eligibility/reward
rules change. Incompatible pending versions become stale; terminal receipts are
never replayed under new rules. Representation changes require a compatibility
plan for recent fingerprints, not a new idempotency key.

## Completion and durable work

[`GenerationStore.begin`](src/main/java/com/mortisai/generation/GenerationStore.java) captures character/owner, effective enablement, reset
epoch, control revision and policy once, when creating the original generation
receipt. Failed-generation retries retain that scope throughout the attempt. On
successful generic completion after character deletion, the transaction clears
the orphaned capture. The completed receipt then identifies a generic reply on
replay and history reads. An in-flight character attempt that succeeds after
deletion retains its original capture. Old V17 receipts have no
scope and cannot be retroactively enabled. Unbound/manual/imported messages and
failed/cancelled/incomplete generations cannot enqueue rewards.

`GenerationStore.complete` flushes the assistant message, marks the receipt completed
with its authoritative `completed_sequence`, and inserts progression work in one
transaction. Only bounded participation statistics/fingerprints are prepared there;
history comparisons, budgets and score application happen in the worker. Failure
to persist the work rolls back the assistant/completion too. A dropped SSE response
after this commit does not undo a successfully persisted turn.

`character_turn_progression` is both queue and terminal receipt. Its primary key is
the internal generation ID, not the client-facing SSE UUID, epoch, or policy version.
It records owner/character, BASIC method, captured scope, source completion order/time,
status/reason, actual applied deltas, relationship versions and claim/retry metadata.
It has no foreign key to conversation/message/generation rows. A composite owned-
character foreign key prevents owner mismatches and cascades on character deletion.

States are PENDING, RUNNING, APPLIED, SKIPPED, STALE and FAILED. Duplicate callbacks,
receipt replays, reuse of a generation key after conversation deletion, resets and
policy changes cannot create another reward for a retained source identity.

`ConversationProgressionWorker` polls every second and handles at most 16 claims
per tick. The internal property `mortis.progression.worker.enabled=false` pauses
polling for maintenance/tests; it is not the character opt-in flag. A 30-second
lease and random claim identity permit recovery by another instance. There are at
most three processing claims, with 2/4-second retry backoff after recoverable failures.
An unavailable database defers recovery to a later tick/lease rather than busy-looping.
All claim/process/retry transactions have five-second timeouts. A permanently failed
item remains a terminal receipt and stops blocking later work.

## Locks, state application and reset

Generation discovers the owned association, acquires character then conversation
locks, and rechecks the association. It holds no such lock during provider I/O.
Workers lock character before ledger rows. Reset/events/manual state changes use
the same character-first convention. Source-independent ledger keys avoid history-
deletion cascades taking worker locks in reverse order. Work for a character is
claimed in source completion order; a live earlier lease/backoff blocks later work.

`CharacterStateService.applyBasicProgression` validates the ledger owner and ACTIVE
account, bounds each proposed delta to 0..1, clamps scores and writes through the
shared relationship-only helper. Stage is preserved. Emotion values, timestamps,
decay, settings, evaluation consent, and their versions are untouched.

Manual saves, validated event rewards and explicit evaluation commits advance the
control revision and invalidate older pending/claimed basic work. Basic credits do
not invalidate a queued or running LLM evaluation: its proposal is a delta applied to
the current scores, so both changes stand. The evaluation store accepts a newer
relationship version only when every step since preparation has its own credited
ledger receipt. Any other relationship change still makes the evaluation stale. No
automatic retry is introduced.

The [evaluation store](src/main/java/com/mortisai/characterstate/StateEvaluationStore.java)
permits one queued or running evaluation per character. Preparation reserves three
eligible completed turns for that character and records the three state versions
and the character row’s update timestamp. Reusing an evaluation ID returns its
existing job. Before applying a running job’s result, the store rechecks the mode,
versions, timestamp and all three source turns. An intervening state edit, reset,
character edit that changes the timestamp, or loss of a source turn can prevent
the result from committing. A completed job cannot apply its proposal again,
including after deletion of the source conversation.

## Privacy and bounded retention

Fingerprints are private derived data, not anonymization. The per-character random
256-bit HMAC key is generated on first enabled capture and retained across restarts,
disable/re-enable and Reset. It is stored only in the internal controls table and
removed on character deletion; it is never serialized through public state APIs.
Keep database access/backups private and avoid JDBC parameter tracing of this data.

Each poll clears at most 500 expired representations. Fingerprints/shingles expire
after seven days; non-text idempotency/credit receipts remain for the character's
lifetime. Work delayed beyond seven days becomes SKIPPED/RETENTION_EXPIRED instead
of extending private representation retention. Polling must run for cleanup; an
administratively paused worker delays physical cleanup until processing resumes.
Routine diagnostics log exception classes only, without conversation content.

## Stage promotion and dashboard updates

Scores promote the stage as described in
[ways relationship state can change](#ways-relationship-state-can-change). Advanced
manual selection remains an explicit override.

The dashboard switch participates in its existing dirty-draft, Save/Refresh,
conflict and Reset lifecycle. The saved status (Disabled / Enabled / Paused by OFF)
is separate from the edited toggle. English and Chinese explain cost, cooldown,
rolling limits and eligibility; details are collapsible.

On a verified completed chat response, the current character entry reads state
immediately and, only while effective, again after 1.5 and 2.5 seconds (at most three
reads, each with a six-second deadline). No per-token polling or reward prediction
occurs. Request identity deduplication and character/account abort scopes suppress
replays and late responses. Unavailable reads quietly stop reconciliation; they
cannot remove a persisted assistant response or disable the composer.

An open Events panel accepts confirmed current state and refreshes server-derived
summaries. It preserves authored scenes, pending attempt/choice identity and
historical results. Monotonic relationship versions and request revisions prevent
older reads overwriting newer state/list results. Opening Events always reads again.
A worker taking longer than this finite window may require reopening Events or
refreshing the dashboard. There is no continuous polling or push subscription.

## Migration and verification

V6 introduced character state and evaluation records. V16 added event progress
and reset epochs, V17 added choice receipts, V18 added progression controls,
generation scope and the durable ledger, and V19 added contextual invitations.
V21 added the romance columns and the ledger's `affection_change`, and V22 the
romance events. The current backend validates V22 before serving HTTP.
Existing installations require the explicit backed-up, writers-stopped
[`upgrade-schema` / `verify-schema` procedure](README.md#explicit-installation-and-upgrades).
Run integration tests only against their disposable database.

From `backend/`, with Java 25 and Docker:

```sh
./mvnw --batch-mode --no-transfer-progress verify -Pintegration
```

Policy/worker unit tests cover language handling, filtering, repetition, pairing,
limits and bounded polling. `ConversationProgressionIT` uses an injected clock,
failing fake providers, real owned sessions and disposable PostgreSQL to test
scope capture, streaming/replay, score bounds, history deletion, leases, retries,
rollback, Reset, ownership, event thresholds/rewards and concurrent state writes.
`ConversationProgressionMigrationIT` verifies populated V17 upgrades preserve state
and keep progression disabled. `RuntimeStartupIT` rejects V18 startup and starts a
separate packaged JVM to process durable work without a user session/provider key.
Gameplay timing tests advance the injected clock. Streaming/background lock
scheduling and external packaged-runtime readiness use bounded wall-clock polling;
these waits do not advance cooldowns or retry provider requests. A separate
connection deterministically verifies that a locked character is deferred until a
later worker tick and credited once. Existing state/event/evaluation tests remain
regression gates.

[CharacterStateIT](src/test/java/com/mortisai/CharacterStateIT.java) covers shared
state across chats, deletion, reset, stale evaluation results and concurrent
updates. `SecurityIT` checks owner isolation before provider work. For focused
persistence checks, select `CharacterStateIT,SecurityIT,BackendIT,GenerationIT,OwnershipMigrationIT`
with the integration profile’s `-Dit.test` option.
