# Mortis AI Frontend

Frontend foundation for an AI companion / chatbot application. Built from the
[official React Router v7 framework template](https://github.com/remix-run/react-router-templates/tree/main/default)
with React, strict TypeScript, Vite, Tailwind CSS v4, ESLint, Prettier, and pnpm.

Character details link to a memory management page for persistent manual memories
and per-character extraction settings. Memory uses server loaders/actions, with
no LocalStorage copy. See the [memory guide](../backend/MEMORY.md).

The memory page also provides extraction modes, explicit paid extraction,
global semantic status and bounded backfill controls. See the
[Step 10 guide](../backend/SEMANTIC_MEMORY.md) for privacy and API cost controls.

Character details now link to **Relationship and mood** for independent fictional
state controls, reset confirmation and optional explicit evaluation. See the
[character state guide](../backend/CHARACTER_STATE.md).

The chat includes a **Conversation summary** link for viewing/editing highlights,
explicit generation, coverage/status, mode selection and confirmed clearing. See
[the summary guide](../backend/CONVERSATION_SUMMARIES.md).

## Setup

Run frontend commands from this directory (`mortis-ai/frontend`). Use Node.js 24
and pnpm 10.13.1 (pinned in `package.json`). If you use nvm, from the repository root:

```sh
cd frontend
nvm install
nvm use
```

Enable the pinned pnpm version through Corepack if needed:

```sh
corepack enable
corepack prepare pnpm@10.13.1 --activate
```

Install dependencies and start development:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open <http://localhost:5173> after starting PostgreSQL and Spring Boot using the
[root setup instructions](../README.md#run-the-backend). The frontend server uses
`BACKEND_API_URL`, defaulting to `http://127.0.0.1:8080`. Copy `.env.example` to
`.env` to override it in development; export it before `pnpm start`.

## Commands

| Command                   | Purpose                                                             |
| ------------------------- | ------------------------------------------------------------------- |
| `pnpm dev`                | Start the Vite development server with hot reload                   |
| `pnpm test`               | Run API client, legacy validation, and translation tests using Node |
| `pnpm i18n:check`         | Validate English/Chinese translation key and structure parity       |
| `pnpm test:e2e`           | Build and test the production BFF using an isolated REST fixture    |
| `pnpm test:e2e:fullstack` | Test the real stack with disposable PostgreSQL (Docker/JDK 25)      |
| `pnpm test:e2e:ui`        | Open the Playwright test UI                                         |
| `pnpm test:e2e:headed`    | Run browser tests with visible Chromium                             |
| `pnpm typecheck`          | Generate route types and run strict TypeScript checking             |
| `pnpm lint`               | Run ESLint; warnings fail the check                                 |
| `pnpm lint:fix`           | Apply available ESLint fixes                                        |
| `pnpm format`             | Format source and configuration files with Prettier                 |
| `pnpm format:check`       | Check formatting without changing files                             |
| `pnpm build`              | Create production client and rendering server bundles               |
| `pnpm start`              | Serve the production build (run `pnpm build` first)                 |

## Project structure

```text
app/
  app.css              Tailwind import and global styles
  root.tsx             Document shell and framework error boundary
  routes.ts            Standard React Router route configuration
  components/
    layout/            Header, sidebar, desktop shell, mobile drawer
    chat/              Existing welcome screen
    common/            Language switcher
  features/chat/
    ChatPanel.tsx      Connects the welcome state, history, and composer
    components/        Input, messages, avatars, typing status, scrolling
    hooks/useChat.ts   Adapts the active conversation to the chat UI
    streaming/         Validated SSE protocol, Unicode parser, cancellation client
    types/chat.ts      Shared message and role types
  features/conversations/
    ConversationProvider.tsx   Feature-level context shared by sidebar and chat
    components/               Conversation list, action controls, native dialogs
    hooks/                    Loader data and per-conversation pending requests
    services/                 Legacy storage helpers (inactive)
    state/                    Legacy transitions (inactive)
    types/                    Conversation and store models
  features/characters/
    CharacterProvider.tsx     Loader-backed character context
    components/               Avatar, form, page, chat launcher, delete dialog
    hooks/                    Fetcher-based async mutations
    services/                 Legacy storage helpers (inactive)
    state/                    Validation, normalization, and pure transitions
    types/                    Character model, avatar presets, and field limits
  i18n/
    config.ts          Supported UI locales, instance factory, typed keys
    I18nProvider.tsx   Hydration-safe detection and preference persistence
    locales/           en.json and zh-CN.json translation resources
  lib/api/             Server-only HTTP clients, response adapters, mutation helpers
  routes/
    mutations.ts       Same-origin resource action for persistent writes
    app-layout.tsx     Persistent providers and the existing application shell
    home.tsx           Chat panel
    characters*.tsx    Character library, creation, details, and editing
tests/                 Node tests, isolated e2e/, disposable fullstack/, support/
public/                Static assets
react-router.config.ts Framework rendering configuration
vite.config.ts         React Router and Tailwind Vite plugins
tsconfig.json          Strict TypeScript and route type configuration
eslint.config.js       JavaScript, TypeScript, and React Hooks lint rules
.prettierrc.json       Formatting defaults
pnpm-lock.yaml         Reproducible dependency versions
```

Add route modules under `app/routes/` and register them in `app/routes.ts`.
Route types are generated into `.react-router/`; do not edit or commit that folder.
Build output and dependencies are also ignored by Git, ESLint, and Prettier.

The template's server rendering is enabled. Its Node server serves the frontend;
its loaders/actions call the independent Spring Boot backend. Production output is written to
`build/client` and `build/server`.

[Tailwind v4](https://tailwindcss.com/docs/installation/using-vite) uses
`@tailwindcss/vite` and the CSS `@import "tailwindcss"` entry point, with no
additional PostCSS configuration. The pnpm workspace configuration allows only
esbuild's dependency build script. No UI component library or external font
service is required.

## Verification

```sh
pnpm test
pnpm typecheck
pnpm lint
pnpm format:check
pnpm i18n:check
pnpm build
pnpm test:e2e
```

Install Chromium once after installing dependencies:

```sh
pnpm exec playwright install chromium
```

Playwright's `webServer` builds the app, starts it at
`http://127.0.0.1:4173`, and stops it when the suite finishes. Keep that dedicated
port free; tests never reuse a running development server. `pnpm test:e2e` includes
the production build, so a separate build is optional when running the full suite.
Linux CI installs browser system dependencies using `--with-deps`.

Tests in `tests/e2e/` cover chat submission, delayed replies, conversation
isolation and persistence, actual English/Chinese UI, and desktop/mobile keyboard
and dialog behavior. Each test has an isolated browser context and a reset in-memory REST fixture.
The fixture pauses Playwright's browser clock after hydration; tests explicitly
advance the deterministic SSE fixture while the BFF talks to the local REST fixture
on port 4199. Tests use one worker to isolate fixture resets.

`pnpm test:e2e:fullstack` requires JDK 25 and Docker. It packages the backend,
creates a disposable PostgreSQL 17 container, and starts Spring Boot on 8089 and
the production frontend on 4174. Keep ports 8089 and 4174 free. It removes
its container afterward, never reads root `.env`, and never connects to the
development database.
Screenshots and traces are retained on failure under `test-results/`, with an
HTML report in `playwright-report/`. Open the report with
`pnpm exec playwright show-report`. These outputs are ignored by Git and tooling.

`pnpm i18n:check` compares nested translation paths and value types, including
empty objects and array entries. It reports missing/extra keys and structural
mismatches and exits unsuccessfully if validation fails. It does not translate
strings. Existing typed i18next access remains unchanged.

Accessibility uses native dialogs/disclosures, named controls, visible focus,
and motion-safe styling. The message log supplies its implicit polite live region;
typing status stays outside it to avoid nested announcements. Keyboard tests do
not replace manual screen-reader, zoom, contrast, or cross-browser review.

## GitHub pull request checks

[Build and test](../.github/workflows/ci.yaml) runs automatically when a pull request
is opened, reopened, or updated, on pushes to `main`, and through the Actions
tab's **Run workflow** button. It uses Node.js from `.nvmrc`, pnpm from
`package.json`, a dependency cache, and a frozen lockfile install. The **PR checks**
job checks formatting, TypeScript, ESLint, Node tests, translations, and Chromium
E2E tests against a production build. Failed browser runs upload diagnostic
reports, screenshots, and traces for seven days.
New commits cancel an older run for the same pull request.

The workflow stays at the repository root. Its shell steps run in `frontend/`;
Node/pnpm setup, lockfile caching, and diagnostic upload paths explicitly point
to the frontend directory. Application configuration, test imports, and the
Playwright server command remain relative to this directory.

To require a passing result before merging, configure GitHub separately after
the workflow has run at least once:

1. Open the repository's **Settings → Branches** and add or edit a branch
   protection rule for `main`.
2. Enable **Require a pull request before merging** and **Require status checks
   to pass before merging**, then select **PR checks** from GitHub Actions.
3. Enable **Require branches to be up to date before merging** so checks cover
   the latest `main`, and **Do not allow bypassing the above settings** if the
   same requirements should apply to administrators.
4. Save the rule. Apply an equivalent rule to any other protected target branches.

The workflow file runs checks; the repository protection rule enforces the merge
requirement. No repository secrets are needed. Container builds can be added when
the project has deployment assets.

## Backend integration and streamed chat

Characters, conversations, and messages come from React Router server loaders.
Character and conversation mutations use fetchers; messages use the same-origin
resource action with cancellation bound to a stable conversation ID. The
server-only native-fetch client validates API responses, maps uppercase backend
roles to frontend roles, normalizes safe errors, and applies a 10-second timeout.

The selected conversation lives in `/?conversation=<UUID>`, preserving refresh
and back/forward selection. Providers share loader data and temporary pending
requests. Spring Boot owns validation, UUIDs, timestamps, ordering, detachment on
character deletion, and message cascade on conversation deletion. Revalidation
refreshes histories and sidebar data after writes.

A send calls the BFF streaming resource action. Spring Boot saves USER once,
streams OpenAI text as temporary presentation state, then persists only the
completed ASSISTANT message. Request UUIDs protect retries from duplicate writes.
Failed submissions retain the draft; failures after saving USER retain that message.
Stop discards partial output; Retry reuses the same saved turn. Drafting during generation,
Enter/Shift+Enter, IME composition, resizing, scrolling, dialogs, mobile navigation,
and English/Chinese controls remain supported. Drafts are ephemeral per chat.

Character routes support listing, direct detail retrieval, creation, editing,
deletion, and starting associated conversations. Personality and system prompts
are loaded by the backend to build character guidance, separately from application
instructions. No browser-supplied persona is sent to the generation endpoint.
See [STREAMING.md](../backend/STREAMING.md) for the event protocol and limits.

LocalStorage is no longer read or written for active characters, conversations,
or messages. Existing snapshots are preserved. The legacy `/import` page remains
available by direct URL, where an explicit preview and confirmation can import a version-1
snapshot once. Original browser data is always kept. UI language preferences still
use browser storage. See [LEGACY_IMPORT.md](LEGACY_IMPORT.md) for the Step 7.1
workflow, limits, transactional receipts, ordering, and retry behavior, and
[INTEGRATION.md](INTEGRATION.md) for the BFF architecture.

## Visual theme

The [modern monochrome design system](THEME.md) uses centralized Tailwind v4
semantic tokens in `app/app.css`, with neutral light/dark palettes following system
appearance. Primary actions, active navigation, form controls, dialogs and small
chat avatars share consistent borders, radii and keyboard focus. User messages use
subtle gray bubbles; assistant text sits directly on the chat canvas.

No theme library, external fonts or new theme settings are introduced. The system
font stack includes English, Chinese and Japanese fallbacks. Contrast checks and
browser regressions run in both appearances; representative
[before/after screenshots](docs/theme-review/README.md) record the visual review.

## UI internationalization

New runtime dependencies: `i18next`, `react-i18next`, and `lucide-react` (icons).
No language detector, global state library, or component library is needed.

The **Settings / 设置** sidebar link opens `/settings`. A single General section
contains the existing native Select component, with three preferences:

- **Auto (System) / 自动（系统）** (`AUTO`, default for new users)
- **English** (`ENGLISH`)
- **简体中文** (`SIMPLIFIED_CHINESE`)

The header no longer contains a language selector. The Settings row stacks on
mobile and uses the same monochrome light/dark tokens and keyboard focus as other
controls. Changing the selected preference applies immediately in Settings without
navigation or a document reload; it does not change chat content or model behavior.

The root loader resolves one initial language from a preference cookie and the
request's `Accept-Language`. Each server render owns an i18next instance with bundled
resources, and hydration initializes that instance with the same resolved language.
HTML `lang`, translated copy and metadata therefore agree on the first render.
Documents are private/no-store and vary on Cookie/Accept-Language.

AUTO respects `navigator.languages` order, with `navigator.language` as a fallback,
and chooses the first supported entry. English regional variants (en-US/en-CA)
resolve to English. All Chinese variants, including zh-CN, zh-SG, zh-TW and zh-HK,
use the available Simplified Chinese UI; Traditional Chinese resources are not
provided. Unsupported lists resolve to English. The server respects Accept-Language
quality weights; after hydration, browser preferences reconcile only if necessary.
The browser's `languagechange` event updates AUTO without overriding a manual choice.
There are no external detection services, geolocation or extra permissions.

The single authoritative preference is the persistent `mortis-ai.ui-language`
cookie, scoped to `/`, SameSite=Lax, with a one-year lifetime and Secure on HTTPS.
Manual values override detection; choosing AUTO replaces the manual value instead
of storing the detected language as a new manual override. Preferences survive
reloads and browser restarts when cookies are retained. Browsers may block/clear
cookies; switching still works for the current visit, but persistence then cannot
be guaranteed. Existing tabs adopt another tab's cookie on their next full reload.

When there is no cookie, a valid legacy LocalStorage value (`en` or `zh-CN`) is
migrated once to an explicit cookie choice, then that legacy key is removed. A
cookie always wins over stale legacy storage; no second preference source is kept.
The old implementation did not distinguish automatically saved languages from
manual choices, so migration conservatively preserves every valid stored value.
Choose AUTO in Settings to follow the browser again. Because the server cannot read
legacy LocalStorage, that first migration can change language once after hydration;
normal cookie-based visits render the correct language immediately.

Components use typed translation keys through `useTranslation`. Add UI copy to
both JSON files, preserving matching keys. Visible copy, accessible labels,
placeholders, error states, the document language, and page metadata are localized.
Language names retain their native labels. This preference applies only to UI:
language updates preserve mounted form drafts and all message contents. Mock replies are
fixed conversation text, separate from UI resources. Only UI copy and timestamp
formatting follow the interface language; it does not set conversation languages
or define character personalities.

## Manual browser checks

- Open Settings from the sidebar and test AUTO, English and 简体中文. Refresh to
  confirm persistence. Clear the `mortis-ai.ui-language` cookie and any legacy key
  to test a genuinely new visit.
- Check the browser console for hydration errors, including with Chinese saved
  before refresh. The raw server response should use the cookie/header-resolved language.
- At 768px and wider, collapse and expand the sidebar. Below 768px, open the
  navigation drawer; use Tab / Shift+Tab, Escape, the close button, and backdrop.
  Focus returns to the opener when closed; resizing to desktop closes the drawer.
- Inspect widths of 320, 390, 768, 1024, and 1440px for horizontal overflow.
  Use the keyboard to reach the skip link, navigation toggle, language selector
  (inside Settings), and message input. Unimplemented profile controls remain disabled.
- Send by clicking Send and pressing Enter. Use Shift+Enter for a new line and
  confirm empty/whitespace input stays disabled. Check Chinese IME confirmation
  does not send a message prematurely.
- Confirm a typing status appears for about a second, only one reply is added per
  submission, and sending remains disabled during the wait. Drafting can continue.
- Send long multiline text and an unbroken string. Scroll up before a reply
  arrives and confirm it does not pull you to the bottom; send again to return to
  the latest message. The composer must stay visible at mobile and desktop sizes.
- With AUTO selected, change browser language preferences while a form draft is
  mounted; its fields and URL should remain unchanged. Manual selection applies
  inside Settings without reloading that page. Navigating away from another form
  still follows the existing route/draft behavior. Refresh to confirm the UI
  preference, conversations, and active history are restored.
  Visit an unknown URL to check the translated error boundary.

- Create several conversations, switch between them during replies, and confirm
  each reply appears only in its originating chat. Rename using Enter/Escape,
  cancel a deletion, then delete an active chat and the last remaining chat.
- Refresh after editing to check restored titles, messages, and active selection.
  Test malformed JSON at `mortis-ai:conversations:v1` and blocked browser storage;
  both should leave the interface usable without hydration errors.

`pnpm test` uses Node 24's built-in test runner and TypeScript stripping, with no
additional dependencies for unit tests. Tests cover isolated histories, reply ordering, duplicate
IDs, title validation, deletion, stale replies, versioned storage round trips,
invalid data, storage failures, and translation-checker behavior. The checked-in
Playwright suite covers the core browser workflows; the manual checks above remain
useful for scrolling, broader responsive layouts, IME, and assistive technologies.

The existing React Router v7 template emits upstream Vite deprecation and v8
migration notices during development/builds. These do not prevent compilation.

Character Initiative is available in the existing character editor in English and
Simplified Chinese. See [backend guidance](../backend/CHARACTER_INITIATIVE.md) for
levels, persistence, migration defaults and model behavior limitations.

Character Expression adds style/length preferences and optional fictional monologue
to the existing editor. Assistant output uses a bounded incremental parser and
escaped React rendering. See [the expression guide](../backend/CHARACTER_EXPRESSION.md).

Each character detail page links to a bilingual Lorebook editor and activation
preview. Lore remains separate from memories and uses backend persistence. See
[the Lorebook guide](../backend/LOREBOOK.md).

The existing character editor now manages optional default portraits and mood
variants. Chat uses small current-state avatars with default/icon fallbacks, with
no polling or image generation. See [the portrait guide](../backend/CHARACTER_PORTRAITS.md).

Search chats in the existing sidebar to find saved messages and jump to historical
results. Conversation menus export complete Markdown/JSON files, independently of
the displayed message window. Both controls support English and Simplified Chinese.
See [the search/export guide](../backend/CHAT_SEARCH_EXPORT.md).

Character library cards use 80px DEFAULT portraits with preset-avatar fallback,
three-line description previews, and separate name/detail links and Start Chat buttons.
Portrait images use the existing revalidating logical resource URLs without mood
selection or per-card metadata queries.
