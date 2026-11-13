# Mortis AI Frontend

Frontend foundation for an AI companion / chatbot application. Built from the
[official React Router v7 framework template](https://github.com/remix-run/react-router-templates/tree/main/default)
with React, strict TypeScript, Vite, Tailwind CSS v4, ESLint, Prettier, and pnpm.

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

Open <http://localhost:5173>. No environment variables or backend service are
required for this scaffold.

## Commands

| Command                | Purpose                                                             |
| ---------------------- | ------------------------------------------------------------------- |
| `pnpm dev`             | Start the Vite development server with hot reload                   |
| `pnpm test`            | Run conversation, storage, and translation-checker tests using Node |
| `pnpm i18n:check`      | Validate English/Chinese translation key and structure parity       |
| `pnpm test:e2e`        | Build and test the production app in headless Chromium              |
| `pnpm test:e2e:ui`     | Open the Playwright test UI                                         |
| `pnpm test:e2e:headed` | Run browser tests with visible Chromium                             |
| `pnpm typecheck`       | Generate route types and run strict TypeScript checking             |
| `pnpm lint`            | Run ESLint; warnings fail the check                                 |
| `pnpm lint:fix`        | Apply available ESLint fixes                                        |
| `pnpm format`          | Format source and configuration files with Prettier                 |
| `pnpm format:check`    | Check formatting without changing files                             |
| `pnpm build`           | Create production client and rendering server bundles               |
| `pnpm start`           | Serve the production build (run `pnpm build` first)                 |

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
    services/          Cancellable mock reply service
    types/chat.ts      Shared message and role types
  features/conversations/
    ConversationProvider.tsx   Feature-level context shared by sidebar and chat
    components/               Conversation list, action controls, native dialogs
    hooks/                    State manager and per-conversation pending requests
    services/                 Versioned storage and runtime validation
    state/                    Pure conversation transitions
    types/                    Conversation and store models
  features/characters/
    CharacterProvider.tsx     Character context and conversation detachment
    components/               Avatar, form, page, chat launcher, delete dialog
    hooks/                    Character manager and hydration-safe initialization
    services/                 Versioned storage and runtime validation
    state/                    Validation, normalization, and pure transitions
    types/                    Character model, avatar presets, and field limits
  i18n/
    config.ts          Supported UI locales, instance factory, typed keys
    I18nProvider.tsx   Hydration-safe detection and preference persistence
    locales/           en.json and zh-CN.json translation resources
  routes/
    app-layout.tsx     Persistent providers and the existing application shell
    home.tsx           Chat panel
    characters*.tsx    Character library, creation, details, and editing
tests/                 Node unit tests and Playwright browser tests in e2e/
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
it does not implement the future backend API. Production output is written to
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
and dialog behavior. Each test has an isolated browser context and localStorage.
The fixture pauses Playwright's browser clock after hydration; tests explicitly
advance the real mock response timer, without sleeps or network services.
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

## Local mock chat

`useChat` adapts the active conversation from the feature-level conversation
manager. Sending immediately appends a user message with its conversation ID,
UUID, and ISO timestamp. `getMockResponse` waits one second and returns fixed
English conversation content. A typing status is shown only in the originating
conversation, and duplicate sends are blocked independently per conversation.
Switching chats leaves replies attached to their original history. Deletion or
unmounting the conversation provider aborts its pending timers. No network
requests or AI calls are made.

The controlled textarea supports Enter to send, Shift+Enter for line breaks,
Chinese IME composition, and automatic height adjustment up to 160px. Empty or
whitespace-only input cannot be sent. Accepted submissions clear the draft.
Messages render as plain text with preserved whitespace and long-string wrapping.

History scrolls independently from the composer. New replies follow the viewport
only when it is already near the bottom (within 80px); scrolling up preserves the
reading position. Sending a new message always returns to the latest message.
The existing welcome screen is shown until the first submission.

## Conversation management and persistence

`ConversationProvider` shares one feature-level reducer between the sidebar and
chat panel. Each conversation has an ID, title, nullable character ID,
and creation/update timestamps; messages reference that conversation ID. New Chat
creates and selects an empty conversation, with a 400ms guard against repeated
clicks creating duplicate empty chats. Sending from the initial welcome screen
also creates a conversation automatically. Default titles are snapshots of the UI
language at creation; changing languages never renames titles or message content.

Conversations are sorted by `updatedAt`, newest first. Adding a user or assistant
message updates this timestamp. Rename trims whitespace and rejects empty titles;
it supports Enter to save and Escape to cancel. Native details disclosures expose
Rename/Delete controls. Native dialogs trap keyboard focus and restore it on
close; deletion requires confirmation and removes associated messages. Deleting
the active chat selects the next most recently updated chat, or the welcome state.
Selecting or creating a conversation closes the mobile drawer.

The separate storage service reads/writes `mortis-ai:conversations:v1` with a
versioned snapshot containing conversations, messages, and the active ID. It
validates object shapes, unique IDs, roles, ISO timestamps, nonempty content/titles,
and message-to-conversation references before restoring data. Unknown versions,
invalid JSON, or malformed records fall back to an empty state. A stale active ID
falls back to the most recent valid conversation. Only validated fields are kept.

SSR and the first browser render start with an empty, loading state. Restoration
runs after hydration, and saving is disabled until restoration completes, so the
initial empty state cannot overwrite saved conversations. Blocked storage or quota
failures keep the app usable in memory. Pending requests, typing/error status, and
unsent drafts are not persisted. Refresh restores saved messages and active chat;
it does not resume an unfinished mock reply. Switching conversations clears the
composer draft. The mock service remains separate for future backend replacement.
No API integration, authentication, or database is included.

## Character system

Open **Characters** in the sidebar or **Choose a companion** on the welcome
screen. `/characters` lists saved characters; `/characters/new` creates one;
`/characters/:characterId` shows details, starts chats, and confirms deletion;
`/characters/:characterId/edit` edits the supported fields. Invalid IDs show a
localized not-found page inside the existing shell after client initialization.

Characters contain a stable UUID, name, description, optional bundled avatar
preset, personality, system prompt, and ISO creation/update timestamps. Form and
manager validation trim text, require a name, and enforce limits: name 80,
description 500, personality 2,000, and system prompt 4,000 characters. Edits
preserve identity and creation time. Avatar choices are bundled Sparkles, Moon,
Flower, and Leaf icons; no uploaded or remote images are stored.

`CharacterProvider` sits beside the conversation feature in the persistent route
layout. Both providers remain mounted when navigating between characters and
chat, so pending demo replies continue in their originating conversation.
**Start Chat** always creates a new character-associated conversation. **New chat**
creates a generic chat. Selecting another conversation resolves that conversation's
own character; it never changes associations or message history. The chat header
and assistant avatars reflect the current character data. Editing a character
updates its displayed information without renaming existing conversations.

Characters use `mortis-ai:characters:v1`, containing `{ version: 1, characters }`.
Conversations keep their existing `mortis-ai:conversations:v1` format; no migration
is needed. Each store validates shapes, unique IDs, timestamps, and supported
values before restoring. SSR and the initial browser render use empty loading
states; saving starts only after initialization. Corrupt data falls back to an
empty store. Blocked storage and quota errors leave the current session usable
in memory.

Deleting a character first detaches its conversations and attempts to persist
them, then removes the character. Conversation IDs, titles, timestamps, active
selection, messages, and pending replies are preserved. After both stores load,
reconciliation clears any reference to a missing character. This also repairs an
orphan caused by an interrupted write or a missing/corrupt character store.
LocalStorage offers no transaction across the two keys; these recovery rules
provide consistency for this prototype. Cross-tab synchronization and durable
saving when browser storage fails are outside the current implementation.

Personality and system prompts are displayed and saved as literal user content;
they are never executed or transmitted. The deterministic mock response service
is unchanged. Interface language changes translate controls, never user-created
character content or saved conversation titles.

The new unit tests cover validation/limits, updates, deletion, storage corruption
and failures, independent snapshots, detachment, reconciliation, and late replies.
Character E2E tests cover CRUD, confirmation/cancellation, refresh, multiple chats,
generic compatibility, pending replies, invalid routes, Chinese UI, keyboard
interaction, and the mobile library. Existing chat and conversation tests remain
in place; keyboard assertions now include the enabled library links.

## Visual theme

The Modern Lavender theme uses Tailwind v4 `@theme` tokens in `app/app.css`:
`canvas` (#FAF8FF), `surface` (#F2EDFC), `accent-surface` (#E9DDFB),
`primary` (#8861B5), and `ink` (#261B43). Assistant bubbles and raised surfaces
are white; user bubbles are soft lavender. Complementary tokens cover muted text,
borders, keyboard focus, and contrasting white button labels. Control and panel
radii are 12px and 16px. Shadows are minimal and color transitions respect reduced
motion. Branding appears at the top of the sidebar, with profile and disabled
settings navigation near the bottom. The active conversation has a lavender
highlight, with titles truncated in the sidebar and accessible action controls.

## UI internationalization

New runtime dependencies: `i18next`, `react-i18next`, and `lucide-react` (icons).
No language detector, global state library, or component library is needed.

The document layout owns an i18next instance through `I18nextProvider`, following
the [react-i18next SSR guidance](https://react.i18next.com/latest/ssr).
Each server render gets its own instance. Both JSON resources are bundled and
initialized synchronously in English, which is also the fallback language.
The server and first browser render match; after hydration an effect reads
`mortis-ai.ui-language` from localStorage, or detects the first supported browser
language. A brief English render before the preferred language is expected.

English regional variants map to `en`. Chinese, Simplified Chinese script tags,
China, and Singapore variants map to `zh-CN`; unsupported languages fall back to
English. Traditional Chinese is not silently mapped to Simplified Chinese.
Manual changes persist to localStorage. Invalid saved values are ignored, and
blocked storage does not prevent switching for the current visit.

Components use typed translation keys through `useTranslation`. Add UI copy to
both JSON files, preserving matching keys. Visible copy, accessible labels,
placeholders, error states, the document language, and page metadata are localized.
Language names retain their native labels. This preference applies only to UI:
changing language preserves the draft and all message contents. Mock replies are
fixed conversation text, separate from UI resources. Only UI copy and timestamp
formatting follow the interface language; it does not set conversation languages
or define character personalities.

## Manual browser checks

- Use the header selector to switch between English and 简体中文, then refresh
  and confirm the selection persists. Clear `mortis-ai.ui-language` to test browser
  language detection on a fresh visit.
- Check the browser console for hydration errors, including with Chinese saved
  before refresh. A raw server response still starts in English by design.
- At 768px and wider, collapse and expand the sidebar. Below 768px, open the
  navigation drawer; use Tab / Shift+Tab, Escape, the close button, and backdrop.
  Focus returns to the opener when closed; resizing to desktop closes the drawer.
- Inspect widths of 320, 390, 768, 1024, and 1440px for horizontal overflow.
  Use the keyboard to reach the skip link, navigation toggle, language selector,
  and message input. Future feature placeholders are disabled.
- Send by clicking Send and pressing Enter. Use Shift+Enter for a new line and
  confirm empty/whitespace input stays disabled. Check Chinese IME confirmation
  does not send a message prematurely.
- Confirm a typing status appears for about a second, only one reply is added per
  submission, and sending remains disabled during the wait. Drafting can continue.
- Send long multiline text and an unbroken string. Scroll up before a reply
  arrives and confirm it does not pull you to the bottom; send again to return to
  the latest message. The composer must stay visible at mobile and desktop sizes.
- Switch languages with a draft and message history present: both must remain
  unchanged. Refresh to confirm the UI preference, conversations, and active
  history are restored.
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
