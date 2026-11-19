# Character Event Engine Foundation

Character events are owned-character progress, independent of conversations.
The foundation can derive eligibility, start an attempt, resolve a registered
outcome, and atomically apply relationship rewards and an optional one-stage
promotion. It exposes internal services only. The production definition catalog
is empty; no chat trigger, event UI, story content, or provider request is added.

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
target. Resolution keys provide the extension point for future predefined choices;
there is no dialogue renderer, free-text resolver, or client-authored reward path.
Identifiers use lowercase letters, digits, dots, underscores, and hyphens, start
with a letter, and contain at most 80 characters. Definitions allow at most 32
prerequisites and 32 outcomes. Individual configured deltas are within -100..100.

`CharacterEventRegistry` collects trusted Spring `Definition` beans at startup.
It rejects duplicate IDs, unknown prerequisites, and prerequisite cycles. Tests
register synthetic definitions; production registers none. This keeps content
registration separate from progression persistence without adding an authoring
platform. A future validated definition loader can supply custom-character
content; registration is currently immutable for the process lifetime.

Bump the definition version when eligibility, resolution keys, or rewards change.
An in-progress attempt pins its definition version and cannot complete against a
changed version. Completed receipts retain their version and rewards; a new
version of the same ID does not award it again. Unfinished obsolete attempts
currently require an explicit state reset. Keep IDs registered to support receipt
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

These are trusted internal methods, not an HTTP API. A future gameplay endpoint
must validate its caller and player choice before invoking completion; model text
and client completion claims are not authoritative. Topic-specific conditions and
free-text interpretation are not implemented.

## Persistence and idempotency

Flyway V16 adds:

- `character_event_epochs`: one monotonic reset revision per character, created
  lazily on start or reset and retained across resets.
- `character_event_progress`: one current event attempt/completion per
  `(character_id,event_id)`, including definition version, epoch, globally unique
  attempt UUID, status, timestamps, selected resolution, and receipt version.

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
The current application schema is V16. Normal HTTP startup validates and rejects
V15-only databases; it does not apply the migration automatically.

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

## Remaining integration work

A later step can add reviewed character definitions and a narrow authenticated
choice API, followed by chat presentation. Define authoring/version-retirement
policy, choice validation, notification behavior, and any automatic trigger or
paid-evaluation consent separately. None is enabled by this foundation.
