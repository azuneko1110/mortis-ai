# Mortis AI

Frontend foundation for an AI companion / chatbot application. Built from the
[official React Router v7 framework template](https://github.com/remix-run/react-router-templates/tree/main/default)
with React, strict TypeScript, Vite, Tailwind CSS v4, ESLint, Prettier, and pnpm.

This initialization includes only a placeholder homepage. A separate backend API
will handle backend responsibilities later. Authentication, database access, AI
integrations, and chatbot functionality are outside the current scope.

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
  routes/
    home.tsx           Index route and page metadata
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
