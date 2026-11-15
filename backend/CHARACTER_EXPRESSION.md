# Character expression (Step 14)

Expression controls presentation during an ordinary user-triggered chat request.
It does not change identity, create autonomous messages or require a formatting
inference call. OpenAI and xAI Grok share the same context and raw text contract.

## Settings and V9

`V9__add_character_expression.sql` adds three character columns with defaults for
both existing and new records, including legacy imports and older SQL writers:

| API field | Values | Default |
| --- | --- | --- |
| `expressionStyle` | `DIALOGUE`, `ROLEPLAY`, `LIGHT_NOVEL` | `DIALOGUE` |
| `responseLength` | `SHORT`, `MEDIUM`, `DETAILED` | `MEDIUM` |
| `internalMonologueEnabled` | boolean | `false` |

DIALOGUE emphasizes speech with minimal narration. ROLEPLAY allows concise
character actions grounded in the scene, without controlling the user or
inventing major events. LIGHT_NOVEL permits supported scene details, gestures and
atmosphere, without requiring elaborate prose or new plot developments.

SHORT prefers brief replies; MEDIUM balances relevant dialogue/description;
DETAILED permits additional relevant detail without filler, fixed word counts or
forcing a quiet character to speak at length. User requests for concise or
speech-only output remain authoritative over presentation preferences.

Existing `POST /api/v1/characters`, `PUT /api/v1/characters/{id}`, GET and list
responses expose the fields. Omitted/null preference fields preserve saved values
on PUT and use defaults on POST. Explicit `false` disables monologue. Unsupported
enums receive HTTP 400; database constraints reject unsupported styles/lengths.
All original fields keep their existing PUT replacement semantics. No migration
V1–V8 is edited; messages and metadata are not rewritten by V9.

Settings belong to a character row. Normal generation follows the conversation's
character reference, and deletion removes the settings while detaching and
retaining conversations/messages. The existing local prototype has no user
authentication or multi-user ownership; this feature preserves character-ID
isolation and does not create a new authentication boundary.

The existing Lavender character editor exposes native, labeled style/length
selects and an explicit monologue checkbox in English/Simplified Chinese.
Defaults are dialogue/medium/off, pending/loading disables the section, failed
saves retain the draft with translated feedback, and storage remains backend-owned.

## Hierarchy and context

One bounded `ExpressionGuidance` block (under 2,600 characters) is appended to the
existing application instructions. It explicitly gives presentation preferences
lower priority than application/security constraints, stable personality/authored
guidance, current user requests/boundaries, relationship/emotion and initiative,
in that order. Memories and summaries remain lower-trust historical data.
Authored personality, descriptions and system prompts are never rewritten.
Expression never automatically introduces romantic or intimate behavior.

Recent-message, semantic-memory and summary budgets and their insertion positions
remain unchanged. Summary/memory enrichment preserves the expression block. If
summaries or semantic retrieval are absent/disabled, recent context still works.
Generic chats do not receive a character expression block.

## Fictional monologue and reasoning

Monologue is authored fictional narrative about the character, distinct from
speech. It is optional even when enabled, only appropriate within the scene, and
cannot imply actual consciousness or knowledge unavailable to the character.
When disabled, guidance says to omit monologue and does not offer thought syntax.

Monologue is never the model's hidden chain of thought, private reasoning tokens,
reasoning traces or provider reasoning summaries. No reasoning API flags are
introduced. The existing provider transport only accepts visible
`response.output_text.delta`; provider reasoning events and encrypted fields are
ignored and never displayed or persisted. A thought tag cannot access a provider
reasoning channel. The setting guides generation; it does not retroactively hide
fictional thoughts in old messages or filter noncompliant visible model text.

## Versioned constrained format

Structured output begins at character zero with this exact marker and LF newline:

```text
[[mortis-expression:v1]]
[dialogue]Hello. 你来了。[/dialogue]
[action]The character gently sets down the guitar.[/action]
[thought]A fictional moment of relief.[/thought]
[narration]The room is quiet.[/narration]
```

Only `dialogue`, `action`, `thought` and `narration` are recognized. Tags are
case-sensitive, flat and carry no attributes. Thought syntax is offered only when
monologue is enabled. Segments should contain at most 2,048 UTF-16 code units.
Plain text remains valid, particularly for dialogue mode or speech-only requests.
There is no JSON requirement or unrestricted Markdown/HTML support.

The marker prevents interpreting legacy unmarked `[thought]...[/thought]` text as
fictional monologue. Parsing depends on versioned raw text, never on the current
character settings, so changing settings or deleting a character cannot change
interpretation of completed messages. As with any in-band format, literal text
beginning with the exact marker opts into that syntax; absent, incomplete or
unknown-version markers remain literal.

## Incremental parser and rendering

`ExpressionParser` scans only new deltas. It retains a marker probe, at most one
short delimiter probe, a pending high surrogate and at most one bounded active
body (2,048 code units, with at most one code point of overflow before fallback).
It emits committed segments; `preview()` exposes the bounded active body for
immediate incremental display. A delimiter split across any number of chunks is
recognized. A split surrogate pair is held until its second half arrives.

Unknown tags/attributes are literal text. Nested or mismatched tags invalidate the
active block and emit its original syntax as literal dialogue. Unmatched opening
or incomplete closing tags are flushed literally at completion. An overlong
active body falls back to literal text including its opening tag; its unmatched
closing tag stays literal. No visible content is discarded or silently truncated.
Incomplete probes may be temporarily hidden while streaming; malformed previews
can change to literal text when finalized.

Outputs merge adjacent like-typed text and split long text into segments of at
most 2,048 code units without splitting valid surrogate pairs. Parser internal
lookahead is bounded independently of total input. Caller-held output necessarily
scales with visible text; the existing transport/browser 16,000-character output
limit bounds live messages. No entire accumulated message is reparsed per delta.

React maps allowlisted types to static styling: normal dialogue, muted italic
actions, subtly bordered fictional thoughts with a translated screen-reader cue,
and paragraph-style narration. All content is escaped React text. No inner HTML,
model-selected components, arbitrary classes/attributes, links, event handlers or
evaluation are supported. Script tags, handler strings, JavaScript URLs and
injection-like text remain inert. Normal text selection/copy retains visible
content without format delimiters; there was no existing message copy button to
replace. Mobile wrapping and the existing chat layout are retained.

## Persistence, replay and streaming lifecycle

PostgreSQL stores authoritative raw assistant text, including the marker/tags,
through the unchanged message API. Rendered HTML/segments are never persisted.
Completed history uses the same parser with finalization; streaming uses its
incremental output. User messages always remain escaped literal text.

Parser state is allocated per generation in the conversation manager and never
shared between conversations or Retry attempts. Stop discards partial output as
before; no partial assistant record is persisted. Completion replaces provisional
segments with the parsed authoritative DTO. Receipt replay returns the exact
stored text without context reconstruction or another provider request. Parser
failures cannot create messages: parsing has no persistence authority.

SSE event names remain `started`, `delta`, `completed`, `error`; no new protocol
or provider adapter is introduced. Existing provider errors, cancellation,
receipts, memory/extraction/state and summary lifecycles are unchanged.

## Cost, verification and limitations

There are no additional LLM, embedding or summary requests for expression. The
instruction tokens and optional richer visible output can increase the cost of
the single existing chat request. Provider output-token limits, timeout and
16,000-character safety controls are unchanged; DETAILED cannot override them.

Unit tests cover all setting combinations, validation, personality precedence,
context enrichment and parser chunk boundaries, malformed/nested tags, Unicode,
long bodies, plain fallback and copy text. PostgreSQL tests cover V8→V9 defaults,
unchanged old text/metadata, persistence, omission compatibility, character
isolation, deletion, cancellation and raw receipt replay. Browser tests exercise
editor persistence/errors/loading, English/Chinese, keyboard focus, inert HTML,
all four segment styles, selection and mobile layout. Fake-provider full-stack
checks for both OpenAI and Grok exercise seven-character provider chunks, rendered
streaming, Stop/Retry, refresh, settings changes and completed receipt replay with
one chat call. Fixtures inject private reasoning markers to confirm exclusion.

These are simulated provider tests, not evidence of live model adherence or
qualitative roleplay quality. No real paid API verification is performed.
Models may ignore tags/style/monologue preferences; plain fallback preserves
readability. Malformed or oversized tags are visible as literal text, and a
provisional style can change on completion. The 2,048-unit segment bound is an
application presentation constraint, not a provider token budget. Boundaries and
scene consistency still depend on model compliance with available context.
Raw tagged messages may appear as quoted text in existing memory/summary flows;
those remain lower-trust historical data and retain their budgets and provenance.

Before expanding the feature, compare reserved/outgoing characters across styles,
lengths and monologue settings on funded live providers. Evaluate concise and
speech-only requests and scene boundaries separately from format compliance.
