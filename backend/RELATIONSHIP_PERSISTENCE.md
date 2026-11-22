# Relationship Progression Persistence Contract

Relationship progress belongs to a private, user-owned character. Every
conversation associated with that character shares its relationship and mood
state. Conversation history and relationship progression have separate lifecycles.

## Ownership and storage

`character_relationships`, `character_emotions`, and `character_state_settings`
are keyed by `character_id`. Their ownership comes from `characters.owner_id`;
`OwnerAccess.character` validates the authenticated user before state access.
Conversations must reference a character with the same owner. The current model
uses private character instances, rather than a shared character catalog with
separate player profiles.

State reads provide defaults without inserting rows. State mutations initialize
missing rows and use the existing character lock and optimistic versions.
Relationship stage thresholds and mood rules remain defined by `CharacterState`.

## Conversation lifecycle

- Creating a conversation leaves existing progress unchanged.
- Generation context reads the current character state for every associated
  conversation, including a newly created conversation after all earlier chats
  have been deleted.
- Deleting one or all conversations does not change persisted relationship,
  emotion, or settings rows, including their versions and timestamps.
- Effective mood can decay on reads. That calculation does not mutate the stored
  emotion or advance its version, so effective mood is not a persistence snapshot.
- Completed evaluation changes remain applied after their source conversations
  are deleted. Conversation deletion is not an undo operation for progression.

Conversation deletion does remove its messages and generation receipts. Associated
`character_state_evaluation_turns` reservations can consequently disappear, while
the completed evaluation record and applied character state remain. These
source-linked reservations are not permanent event completion records.

## Explicit reset and character deletion

Character State Reset is a separate, owner-authorized operation requiring the
current relationship, emotion, and settings versions. It sets familiarity and
trust to `0`, stage to `STRANGER`, mood and intensity to `NEUTRAL` / `0`, and
evaluation mode to `MANUAL`. Reset advances the three versions and retains the
character, conversations, memories, and existing evaluation checkpoints. It also
clears character event progress and advances its durable reset epoch atomically,
so old attempts cannot apply rewards afterward. Pending
evaluations based on the previous versions cannot overwrite the reset. Basic
progression is disabled again; old generation scopes and queued work cannot restore
scores. Current-epoch Trust pairing resets, while durable idempotency receipts,
rolling credited-interaction limits, cooldown history and recent fingerprints remain.

Deleting the character follows the existing deletion lifecycle: character state,
memories, and evaluations cascade with the character. Conversations are detached
from it and their history remains. This differs from deleting a conversation.

## Evaluation and concurrency

A manual request in saved `LLM_ASSISTED` mode can invoke the provider to evaluate
eligible completed turns. Automatic semantic evaluation on chat completion is
unimplemented. Separately, eligible completed turns can earn Familiarity and Trust
through deterministic participation rules without a provider call. The owner must enable
basic progression explicitly. It defaults to false for existing and new characters.
OFF pauses progression while preserving the saved preference. The atomic versioned state PUT accepts optional
`basicProgressionEnabled`; GET returns that preference and `basicProgressionEffective`. Eligible
turns must belong to conversations for the authorized character; another owner's
completed turns cannot qualify it for evaluation.

State writes reject stale versions. Evaluation preparation reserves source turns,
completion applies a validated result once, and changes such as reset invalidate
incompatible pending results. Replaying a completed evaluation does not apply its
changes again, including after source conversation deletion. Scores alone do not
automatically promote a relationship stage.

See [deterministic progression](CONVERSATION_PROGRESSION.md) for V18's completion
handoff, relationship-only writes, retention, leases and conservative evaluation
compatibility. Applied basic receipts and pending derived facts survive conversation
deletion; private representations expire after seven days.

## Character events

The [Character Event Engine Foundation](CHARACTER_EVENTS.md) persists event
attempts/completions and a reset epoch on the owned character. Event records and
awarded outcomes survive conversation deletion. Completion is backend-validated
and transactionally protected against duplicate rewards. Explicit Character State
Reset clears event progress and advances the epoch; completed events then become
replayable when eligible. Character deletion removes the event records.

Authenticated event APIs expose predefined choices through the same internal
engine. V17 persists selected choices and stable historical resolution receipts;
retries do not reapply rewards. The catalog is empty by default. The First
Practice Together pilot requires explicit registration for one character UUID.
With separate owner consent, eligible turns can produce a
[contextual invitation](EVENT_INVITATIONS.md) to an authored event. The owner
chooses whether to accept it. Invitation consent is independent of evaluation
mode and basic progression. Reset disables that consent and expires outstanding
offers. Deleting the source conversation preserves character-scoped offers and
event progress.
A character-scoped Chat event panel now displays predefined choices and results
without adding messages to conversation history. Manual stage editing remains an explicit management override.

## Implementation and verification

- [State records, transitions, and decay](src/main/java/com/mortisai/characterstate/CharacterState.java)
- [State reads, writes, reset, and versions](src/main/java/com/mortisai/characterstate/CharacterStateService.java)
- [Evaluation reservation and completion](src/main/java/com/mortisai/characterstate/StateEvaluationStore.java)
- [Conversation lifecycle](src/main/java/com/mortisai/conversation/ConversationService.java)
- [Generation context and completion](src/main/java/com/mortisai/generation/GenerationStore.java)
- [State schema](src/main/resources/db/migration/V6__add_character_state.sql)
- [Ownership constraints](src/main/resources/db/ownership-finalization/V13__finalize_ownership.sql)

`CharacterStateIT` verifies shared context, non-default state retention after all
conversations are deleted, complete reset defaults and retained data, committed
evaluation retention, stale-result rejection, concurrency, and idempotency.
`SecurityIT` verifies real-session owner isolation and rejects foreign state
operations and foreign conversation evidence before evaluation provider work.
`BackendIT`, `GenerationIT`, and `OwnershipMigrationIT` cover the surrounding
conversation, generation, and database ownership behavior.

From `backend/`, using Java 25 and Docker:

```sh
./mvnw --batch-mode --no-transfer-progress verify -Pintegration \
  -Dit.test=CharacterStateIT,SecurityIT,BackendIT,GenerationIT,OwnershipMigrationIT
```

The integration suites use disposable PostgreSQL databases. `CharacterStateIT`
rejects provider calls and uses deterministic evaluation proposals; `SecurityIT`
and `GenerationIT` use fake providers. No real provider requests are needed.
