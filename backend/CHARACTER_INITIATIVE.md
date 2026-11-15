# Character initiative (Step 13)

Initiative applies only to normal user-triggered chat. There are no autonomous
messages, notifications, background generation, schedules or initiative jobs.
Step 12 is implemented: existing rolling summaries are reused when available;
recent messages provide continuity when a summary is absent, disabled or fails.

## Levels and defaults

- **LOW** focuses on the current message, rarely introduces topics, asks useful
  questions and avoids unsolicited callbacks.
- **MEDIUM** occasionally offers relevant observations or follow-ups and continues
  meaningful unfinished topics.
- **HIGH** participates more readily with relevant continuity, opinions,
  observations and meaningful follow-ups.

No level mandates a question, longer response or fixed reply length. Initiative
is an enum, independent of affection, relationship scores and emotional state.

Flyway **V8__add_character_initiative.sql** adds a constrained, non-null column on
`characters`. Existing characters receive **LOW** without rewriting prompts,
metadata or history. New entity/API creations use **MEDIUM** unless explicitly configured. Legacy
imports preserve older behavior through the SQL default **LOW**, as do older
SQL writers that omit the column. Applied migrations V1–V7 remain unchanged.

## API and editor

Existing `POST /api/v1/characters` and `PUT /api/v1/characters/{id}` accept
`initiative: "LOW" | "MEDIUM" | "HIGH"`. GET, list, create and update responses
include it. Unsupported values receive HTTP 400. Omitted or null initiative
uses MEDIUM on creation and preserves the stored value on update, allowing old
clients to edit without resetting the setting. PUT still replaces the other
supported character fields. Unknown IDs receive 404.

The existing character editor has a native, labeled select with English and
Simplified Chinese explanations. Settings persist through the backend; local
storage is not their source of truth. Loading and saving disable the select;
existing loader and mutation errors provide translated feedback, and failed saves
retain the selection for retry.

Initiative belongs to the character row and reaches only conversations associated
with that character. Deleting the character removes the setting and detaches
conversations while retaining messages. This local prototype has no authentication
or user ownership; isolation is by existing character/conversation IDs, not a
new multi-user security boundary.

## Context and personality

`InitiativeGuidance` creates one bounded block (under 1,800 characters) appended
to the existing application/system section by `ConversationContextBuilder`.
The block enforces stable personality and current user boundary precedence. User-authored personality, description and system prompt stay literal
and unchanged. A quiet character at HIGH can contribute a brief observation;
LOW does not remove an outgoing character's expressive style.

The same existing context carries relationship and emotional state, recent
messages, semantic memories and rolling summaries. Memory/summary enrichment
preserves the guidance, instruction indices, independent retrieval/summary
budgets, recent-message budget and current user message. Generic chats have no
character initiative block. Retrieved memories and summaries remain lower-trust
data and cannot override application constraints or stable personality.

## Boundaries and repetition

Guidance prioritizes the current request, including requests to just answer,
change subject, stop questions and avoid a topic. It instructs the model never
to revive rejected topics and to inspect recent replies for repeated questions,
concerns, reassurance and callbacks. A relevant observation or no follow-up is
acceptable. No randomness, counters, scheduling or deterministic cooldown is
introduced. Guidance excludes guilt, emotional pressure, dependency-building,
exclusivity, fictional affection as proof of a real relationship, and claims of
thinking about or monitoring the user while inactive.

## Providers, lifecycle and cost

OpenAI and xAI Grok receive the same guidance through their existing Responses
API adapters (Grok translates the developer role to system as before). The SSE
started/delta/completed/error contract and generation lifecycle are unchanged.
Completed receipt replay returns persisted output without rebuilding context or
calling a provider. Stop/cancellation still cannot commit partial assistant text;
Retry retains existing receipt rules.

Initiative adds no inference, embedding or summary requests. It reuses context
already available to chat. The extra instruction tokens can slightly increase
the cost of the existing chat request. Existing opt-in extraction/evaluation and
manual summary generation retain their own independent costs.

## Verification and limitations

Unit/MVC tests check validation, defaults, character isolation, per-level guidance,
personality and boundary precedence instructions, no-summary fallback and context
preservation. PostgreSQL tests check V7→V8 migration, persisted values, old-client
updates, constraints, deletion/detachment and completed receipt replay. Browser
tests cover keyboard focus, native selection, persistence, translations, saving and errors.
The full-stack initiative test runs against both fake OpenAI and fake Grok,
inspects actual HTTP payloads for all levels and verifies one chat call per turn.
Existing suites cover streaming, Stop, Retry, memory, state and summaries.

These assertions establish context delivery and lifecycle behavior, not
probabilistic model compliance. Live-provider qualitative verification is separate
and was not performed; no paid provider calls are authorized by this step.
Boundaries and repetition protection rely on model compliance and available
bounded context. Rejected topics outside retained context may be forgotten; no
new durable boundary ledger is introduced. There is no deterministic guarantee
that a particular reply asks a question or avoids one. Qualitative evaluation
should compare reserved/outgoing personalities at each level over multiple turns,
including rejected topics, short answers and repeated memory opportunities.
