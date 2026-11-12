# Mortis AI

Frontend foundation for an AI companion / chatbot application. Built from the
[official React Router v7 framework template](https://github.com/remix-run/react-router-templates/tree/main/default)
with React, strict TypeScript, Vite, Tailwind CSS v4, ESLint, Prettier, and pnpm.

Step 3 adds a local mock chat interface to the responsive lavender application shell.
Send multiline messages, view timestamped replies, and switch between English and
Simplified Chinese UI. Companion selection, sidebar conversation titles, profile,
and settings remain disabled layout demonstrations.

A separate Spring Boot API will handle backend responsibilities later.
Authentication, database access, API integration, character management, and AI
functionality remain outside the current scope.

## Setup

Use Node.js 24 and pnpm 10.13.1 (pinned in `package.json`). If you use nvm:

```sh
cd mortis-ai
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

| Command             | Purpose                                                 |
| ------------------- | ------------------------------------------------------- |
| `pnpm dev`          | Start the Vite development server with hot reload       |
| `pnpm typecheck`    | Generate route types and run strict TypeScript checking |
| `pnpm lint`         | Run ESLint; warnings fail the check                     |
| `pnpm lint:fix`     | Apply available ESLint fixes                            |
| `pnpm format`       | Format source and configuration files with Prettier     |
| `pnpm format:check` | Check formatting without changing files                 |
| `pnpm build`        | Create production client and rendering server bundles   |
| `pnpm start`        | Serve the production build (run `pnpm build` first)     |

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
    hooks/useChat.ts   Local conversation state and pending-request guard
    services/          Cancellable mock reply service
    types/chat.ts      Shared message and role types
  i18n/
    config.ts          Supported UI locales, instance factory, typed keys
    I18nProvider.tsx   Hydration-safe detection and preference persistence
    locales/           en.json and zh-CN.json translation resources
  routes/
    home.tsx           Composes the application shell and welcome content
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
pnpm typecheck
pnpm lint
pnpm format:check
pnpm build
```

## Local mock chat

`useChat` keeps the current messages in React state. A valid submission immediately
adds a user message with a UUID and ISO timestamp, then calls `getMockResponse`.
The service waits one second and returns fixed English conversation content.
A typing status is shown during the wait. Submissions are blocked until the reply
finishes, while the input remains available for drafting the next message.
An AbortController cancels the timer when the chat component unmounts; aborted
requests cannot update state. No network requests or AI calls are made.

The controlled textarea supports Enter to send, Shift+Enter for line breaks,
Chinese IME composition, and automatic height adjustment up to 160px. Empty or
whitespace-only input cannot be sent. Accepted submissions clear the draft.
Messages render as plain text with preserved whitespace and long-string wrapping.

History scrolls independently from the composer. New replies follow the viewport
only when it is already near the bottom (within 80px); scrolling up preserves the
reading position. Sending a new message always returns to the latest message.
The existing welcome screen is shown until the first submission.

Conversation state is ephemeral: refreshing or leaving the route clears it. There
is no conversation management or persistence. The mock service is isolated from
the UI for a future replacement with a backend client; none is implemented here.

## Visual theme

The Modern Lavender theme uses Tailwind v4 `@theme` tokens in `app/app.css`:
`canvas` (#FAF8FF), `surface` (#F2EDFC), `accent-surface` (#E9DDFB),
`primary` (#8861B5), and `ink` (#261B43). Assistant bubbles and raised surfaces
are white; user bubbles are soft lavender. Complementary tokens cover muted text,
borders, keyboard focus, and contrasting white button labels. Control and panel
radii are 12px and 16px. Shadows are minimal and color transitions respect reduced
motion. Branding appears at the top of the sidebar, with profile and disabled
settings navigation near the bottom. The first disabled sample conversation
previews the selected style; no conversation selection behavior is implemented.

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
  unchanged. Refresh to confirm the UI preference persists while history clears.
  Visit an unknown URL to check the translated error boundary.

No test framework is installed. Browser automation was run using temporary
Playwright tooling outside the project for submission, IME, duplicate guarding,
mock replies, typing status, autosizing, scrolling, localization, and responsive
checks. No new runtime or development dependencies were needed for Step 3.

The existing React Router v7 template emits upstream Vite deprecation and v8
migration notices during development/builds. These do not prevent compilation.
