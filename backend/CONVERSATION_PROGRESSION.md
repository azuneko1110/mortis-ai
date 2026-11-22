# Deterministic conversation progression

Steps 5B–5C provide a default-disabled basic progression pipeline with explicit
owner opt-in in the Character State Dashboard. It makes no
LLM, evaluation, embedding, or event-generation requests. Normal generation still
uses its existing provider once; scoring is independent background database work.
The application remains Java 25 / Spring Boot 4.1.2.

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
policy version 1. Scores are fictional gameplay values, not judgments about the
user's sincerity, respect, kindness, or psychological state.

| Parameter                | Implemented value                                                              |
| ------------------------ | ------------------------------------------------------------------------------ |
| Familiarity              | +1 per credited interaction, clamped to 100                                    |
| Trust                    | +1 for every second credited interaction in the reset epoch                    |
| Cooldown                 | 120 seconds between credited completions, per character                        |
| Rolling budget           | 12 credited interactions per rolling 24 hours, across conversations and resets |
| Maximum basic growth     | +12 Familiarity / +6 Trust per rolling 24 hours                                |
| Participation            | At least 12 Unicode letters, with 5 distinct letters, on both sides            |
| Normalized input bound   | First 512 letters per message                                                  |
| Repetition history       | Latest 50 relevant earlier candidates, within 7 days                           |
| Near-duplicate threshold | Jaccard similarity >=0.80 on bounded keyed character trigrams                  |
| Derived representation   | HMAC-SHA256 digest and at most 64 keyed shingle digests                        |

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
backlog from applying more than +12 Familiarity/+6 Trust within 24 hours. Work that
exceeds either budget is terminally skipped rather than banked for later.
Clock regressions relative to the last credited completion receive no credit.

Adjust constants deliberately and bump policy version when eligibility/reward
rules change. Incompatible pending versions become stale; terminal receipts are
never replayed under new rules. Representation changes require a compatibility
plan for recent fingerprints, not a new idempotency key.

## Completion and durable work

`GenerationStore.begin` captures character/owner, effective enablement, reset
epoch, control revision and policy once, when creating the original generation
receipt. Failed-generation retries retain that scope. Old V17 receipts have no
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
control revision and invalidate older pending/claimed basic work. Basic scoring
continues to invalidate incompatible LLM evaluation snapshots through the existing
strict relationship-version checks. No evaluator guard was relaxed; this can
increase stale explicit evaluations; users must review current state before explicitly
requesting another paid evaluation. No automatic retry is introduced.

Reset atomically restores existing 0/0 Stranger, Neutral/0, Manual defaults, disables
basic progression, advances the shared durable reset epoch, clears event progress,
and stales old work. Trust pairing starts over because it counts only current-epoch
credits. Historical credited rows, rolling budget/cooldown history and repetition
history survive, so Reset cannot refill earning limits. A generation started before
Reset cannot finish afterward with a refreshed eligibility scope.

Conversation deletion retains queued work and applied receipts, as well as character
state. Pending work can finish from its derived facts without retaining source text.
Character deletion cascades controls/ledger; conversations retain their established
detached history behavior. No full transcript is copied into progression storage.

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

## Events and future integration

Scores alone never change Stage or start/complete events. Existing event eligibility
reads current scores, required Stage and prerequisites when queried. Thresholds
remain 10/5 Acquaintance, 35/25 Familiar, 70/60 Close. Progression event completion
remains the normal gameplay promotion path; existing advanced manual selection is
still an explicit override. The default production catalog remains empty. The
[First Practice Together pilot](CHARACTER_EVENTS.md#first-practice-together-pilot-step-6a)
can be registered explicitly for one character UUID, without changing scoring rules.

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

Automatic semantic evaluation remains a future, separately authorized milestone.

## Migration and verification

V18 adds controls, captured generation scope and the durable ledger. Step 5C
needs no additional migration. V6/V16/V17 are
unchanged. The current backend validates schema V19 (contextual invitations) before serving HTTP.
Upgrades run through the explicit installer.
Existing installations require the explicit backed-up, writers-stopped
[`upgrade-schema` / `verify-schema` procedure](README.md#explicit-installation-and-upgrades).
Do not enable fixtures or apply migrations to personal/development databases through
a test harness. No existing database was migrated by this implementation's tests.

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
