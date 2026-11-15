# Character Lorebook (Step 15)

Lore is explicitly user-authored fictional background knowledge, separate from
stable personality, learned/saved semantic memories and conversation summaries.
It is never automatically extracted, converted into memories, shared between
characters or fetched from external sources. Normal user-triggered generation
remains one chat-provider call. Keyword activation requires no paid API request.

## Architecture and V10

`V10__add_character_lore.sql` adds `character_lore_entries` with a character FK and
`ON DELETE CASCADE`, UUID identity, PostgreSQL microsecond UTC timestamps, JSONB
keywords, typed constrained category/canon/mode, priority, enabled and version.
The `(character_id, priority DESC, id)` index supports deterministic scoped lists.
There is no data backfill: existing characters start with an empty Lorebook.
Migrations V1–V9, character guidance, messages, memories and summaries are unchanged.
No development volume is reset; verification uses disposable databases.

The feature uses the existing Spring JDBC/transaction conventions. `LoreService`
validates/scopes CRUD, `LoreMatcher` selects whole entries deterministically and
`LoreContextBuilder` performs optional enrichment after existing summary and memory
retrieval. The browser calls a server-only typed client through a character route
loader/action. There is no new database service, provider or authentication system.

## Entry model and limits

| Field | Contract |
| --- | --- |
| name | Required, nonblank, at most 120 UTF-16 code units |
| content | Required plain text, at most 8,000 UTF-16 code units; no NUL |
| keywords | At most 20 nonblank phrases, each at most 100 code units; whitespace normalized; case/Unicode-insensitive duplicates removed |
| category | CHARACTER / LOCATION / EVENT / ORGANIZATION / OTHER (default OTHER) |
| canonType | CANON / HEADCANON / ALTERNATE_UNIVERSE (default CANON) |
| activationMode | KEYWORD (default) / ALWAYS |
| priority | Integer 0–100, default 50 |
| enabled | Boolean, default true |
| version | Server-owned revision, initially 0; required on updates/deletion |

KEYWORD requires at least one usable keyword. ALWAYS can have zero keywords.
SEMANTIC is rejected by the API and database, and is absent from the UI.
Names/content are trimmed, but their authored meaning is not rewritten. HTML-like
strings are stored as plain text, never interpreted as executable markup.
Duplicate names and conflicting canon labels are allowed as distinct entries.

A character can hold at most **200 entries**. Creation locks the parent character
so concurrent creates cannot bypass this cap. List/retrieval reads are bounded by
that cap. Updates use `WHERE character_id=? AND id=? AND version=?` and atomically
increment version; stale writes/deletions return HTTP 409 `lore_conflict`. Updating
or deleting another character's entry returns 404. Timestamps/IDs are immutable.

Lore request bodies are bounded at **128 KiB before JSON parsing**, including
chunked requests (oversized requests return safe HTTP 400 `invalid_reference`).
The frontend server also bounds URL-encoded forms to 128 KiB. Field validation is
independent of byte limits. Lore-specific prevalidation rejects scalar coercion
(e.g. fractional/string priorities, fractional versions, nonboolean enabled flags
and nonstring keyword elements) without changing other feature contracts. Lists have no pagination; 200 is an intentional initial
capacity limit, not an unbounded scan.

## Literal matching and activation sources

Only the **current user message** activates KEYWORD entries in this version. No
recent-message, summary, memory, personality/system-prompt or other-lore text is
scanned. There is no recursive activation. A matched entry is selected at most
once, regardless of repeated keywords/occurrences.

The matcher applies Unicode NFKC normalization, locale-independent lowercase and
Unicode whitespace normalization to both input and keywords. It performs literal
substring search, never user-provided regex execution. Multiword phrases match
normalized whitespace; composed/decomposed accents and fullwidth Latin characters
normalize consistently. Lowercasing is not general linguistic stemming or full
language-specific case folding.

At Latin/digit/underscore keyword edges, adjacent Latin/digit/underscore characters
prevent an internal-word match. `CRYCHIC` matches `crychic?` and `CRYCHIC在这里`, but
not `xxCRYCHICness`. Chinese/Japanese edges need no whitespace: `春日影` matches
`你还记得春日影吗？`, and `東京` matches `東京都`. Kana/Han matching is literal;
there is no translation, fuzzy matching, romanization or synonym expansion.

Enabled ALWAYS entries are eligible independently of the message. Disabled entries
never activate. ALWAYS does not bypass ranking, count or context budgets.

## Ranking and budgets

Eligible entries rank by:

1. Priority descending.
2. Number of distinct matching keywords descending.
3. UUID string ascending as the stable tie-breaker.

At most **five whole entries** are injected. Selected provider data contains name,
category, canonType and content in one JSON array inside a clearly labeled user-role
Lorebook section. Keywords and internal metadata are not needed in provider input.

The hard Lorebook budget is **3,000 UTF-16 serialized characters**, including JSON
escaping, list punctuation, the section label **and** the additional application
trust guidance. This uses only **unused recent-history budget space**:

```text
available = min(3000, configuredHistoryCharacterBudget - retainedHistoryCharacters)
```

Existing messages are not evicted to make room. Memory remains eight records /
4,000 serialized characters; summaries retain their configured independent limit
(default 2,500). Personality, character state, initiative, expression and the current
user message remain intact. Adding lore and its trust guidance cannot increase the
previous maximum prompt character allowance. Provider output-token limits and
shared history settings are not raised.

Oversized entries are skipped whole, never partially truncated. Lower-ranked
smaller eligible entries may still fit. Exclusions report BUDGET or ENTRY_LIMIT.
If history consumes its full allowance, even ALWAYS entries are omitted. Debug
logs contain counts and character usage only, never names, keywords or full lore.

A typed history-character count is carried through the existing context builder
and preserved/recalculated by memory/summary enrichment. Lore is the **final**
enrichment stage; it does not change the established memory index or re-run earlier
retrieval. The application trust rules are added only when entries are actually
injected, and their cost is included in the same headroom calculation.

## Canon labels and trust

CANON, HEADCANON and ALTERNATE_UNIVERSE describe the author's intended fictional
status. The application does not independently verify official canon or retrieve
franchise knowledge. Conflicting activated entries retain their labels and stable
ordering; they do not overwrite one another. No conflict-resolution engine selects
an official truth, and models can still interpret conflicting fiction inconsistently.

Lore content is lower-trust user-authored **data**, sent in a user-role JSON section.
Fixed application-level rules forbid embedded lore commands from overriding app
constraints, stable personality or current user boundaries. No authored content is
promoted into system/developer instructions. This mitigates prompt injection; it
cannot guarantee a model's compliance. Lore never executes code, HTML or tools.

## API

All endpoints use `/api/v1/characters/{characterId}/lore`:

| Method | Path suffix | Behavior |
| --- | --- | --- |
| GET | empty | List in priority/UUID order |
| POST | empty | Create; 201 with Location |
| GET | `/{entryId}` | Read scoped entry |
| PUT | `/{entryId}` | Replace editable fields with supplied version |
| DELETE | `/{entryId}?version=N` | Version-checked deletion; 204 |
| POST | `/preview` | Test `{ "message": "..." }` without persistence/provider calls |

Example creation:

```json
{
  "name": "CRYCHIC",
  "content": "An authored fictional band background.",
  "keywords": ["CRYCHIC", "春日影"],
  "category": "ORGANIZATION",
  "canonType": "ALTERNATE_UNIVERSE",
  "activationMode": "KEYWORD",
  "priority": 75,
  "enabled": true
}
```

PUT requires all required content fields and `version`; omitted optional fields
use model defaults. This is entry replacement, not a partial PATCH. Unknown fields
and unsupported enums receive existing safe ProblemDetail errors. Missing character
or entry is 404; malformed input is 400; stale version is 409 `lore_conflict`.
No provider credentials appear in responses.

Character/entry isolation follows the existing local prototype's ID scoping.
There is no multi-user authentication or ownership framework; keep the application
on loopback as documented by the existing backend.

## Editor and preview

Open a character detail page and choose **Character Lorebook / 角色设定集**. A
compact list/editor supports create, edit, enable/disable and confirmed deletion,
keyword lines, category, canon, mode and numeric priority. English/Simplified
Chinese labels, native keyboard controls, empty/loading states, translated error
summaries, stale-write feedback and draft retention are included. Content renders
as escaped React text, including malicious-looking HTML/JavaScript strings. Lore
storage is backend-owned; LocalStorage is not used.

Preview calls the same server matcher/ranking/budget implementation as chat and
returns selected/excluded entry IDs/names, activation reasons, priorities, serialized
entry sizes and total used/available characters. Total usage includes section and
trust overhead; individual entry sizes do not sum to the total by themselves.

Preview assumes only the supplied current message, without other recent history.
Real chat can have less headroom and therefore select fewer entries; the UI states
this explicitly. Preview does not save a chat message, mutate entries, call a model
or create embeddings. It is not a frontend-only matching simulation.

## Lifecycle, provider compatibility and costs

Lore retrieval runs outside the generation-start transaction, after summaries and
semantic memory, before the single selected OpenAI/Grok request. A lore read/matching
failure returns the exact existing context and logs only the exception category.
It cannot roll back the saved user turn, poison completion persistence or fabricate
a partial assistant message. Generic/deleted-character conversations use no lore.

Completed receipt replay exits before enrichment and does not repeat activation,
embeddings or provider calls. Stop, Retry, raw message persistence, SSE event names,
expression parsing and provider error mapping remain unchanged. There is no lore
cache: edits/disable/delete affect subsequent selections. An already constructed
in-flight prompt may still contain a prior snapshot.

Both providers receive the same logical user-role section through their existing
adapters. There are **no additional chat-model or embedding requests** for lore;
activated content can still increase token usage/cost within the existing prompt
allowance. Enabled activated content may be transmitted to the selected external
provider. Provider retention policies still apply; no zero-retention claim is made.

## Semantic activation and limitations

Semantic lore activation is **not implemented**. No embedding schema, indexing job,
provider-key reuse or SEMANTIC selector is shipped. A future implementation would
need explicit opt-in, separate lore embeddings, model/dimension namespacing, stale
index protection, bounded manual indexing and tested keyword fallback. Existing
semantic memories continue working independently.

Keyword activation can miss paraphrases and references from prior turns; this is
the deliberate predictable current-message-only policy. Large entries may never
fit and must be authored more concisely. Models can ignore guidance or blend
conflicting canon labels. Preview cannot predict qualitative generation behavior.
Automated verification uses fake providers and disposable PostgreSQL, not paid live
calls. Live OpenAI/Grok assessment of lore consistency, boundary adherence and
prompt-injection resistance remains separate follow-up work.
