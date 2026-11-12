# Mortis AI

Frontend foundation for an AI companion / chatbot application. Built from the
[official React Router v7 framework template](https://github.com/remix-run/react-router-templates/tree/main/default)
with React, strict TypeScript, Vite, Tailwind CSS v4, ESLint, Prettier, and pnpm.

Step 2 adds a responsive application shell and English / Simplified Chinese
UI translations. The welcome screen, companion selection, recent conversation
titles, profile, and composer are layout demonstrations. You can type a local
draft, but sending messages and all future actions are disabled.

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
    chat/              Welcome screen and UI-only composer
    common/            Language switcher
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

## Visual theme

The Soft Mint Minimalism theme uses Tailwind v4 `@theme` tokens in `app/app.css`:
`canvas` (#F0FAF6), `surface` (#DDF3EA), `mint` (#A8DDC9), `primary` (#59A58C),
and `ink` (#174B43). Complementary tokens cover muted text, raised surfaces,
borders, keyboard focus, and contrasting button labels. Control and panel radii
are 12px and 16px. Shadows are minimal and color transitions respect reduced
motion. The first disabled sample conversation previews the selected style;
no conversation selection behavior is implemented.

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
changing language preserves the local draft and does not translate user messages,
set conversation languages, or define character personalities.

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
- Type a draft and switch languages: the draft should remain unchanged and the
  send button should remain disabled. Visit an unknown URL to check the translated
  error boundary.

The existing React Router v7 template emits upstream Vite deprecation and v8
migration notices during development/builds. These do not prevent compilation.
