# Mortis AI

Mortis AI is an AI companion / chatbot project. This repository separates the
working frontend from the planned Spring Boot backend.

```text
mortis-ai/
├── frontend/       React Router v7 application, tooling, and tests
├── backend/        Reserved for the future Spring Boot application
├── .github/        Repository-wide GitHub Actions workflows
├── .gitignore     Ignore rules for the entire repository
└── README.md
```

The frontend currently runs entirely locally with deterministic mock replies,
character and conversation management, browser storage, and English/Simplified
Chinese UI. It uses React, strict TypeScript, Tailwind CSS v4, and i18next.

## Run the frontend

From the repository root, use Node.js 24 and pnpm 10.13.1:

```sh
cd frontend
nvm install
nvm use
corepack enable
corepack prepare pnpm@10.13.1 --activate
pnpm install --frozen-lockfile
pnpm dev
```

The `nvm` commands are optional if Node.js 24 is already active. Open
<http://localhost:5173>. No backend or environment variables are required.

The package manifest, lockfile, Node version, and pnpm configuration live in
`frontend/`. Run all pnpm commands there; there is no root Node package or shared
JavaScript workspace. From the root, `pnpm --dir frontend <command>` also works.

## Verify the frontend

From `frontend/`:

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm i18n:check
pnpm format:check
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

Playwright builds the production application, starts it on
<http://127.0.0.1:4173>, and stops it after testing. Keep that port free. Failure
screenshots, traces, and HTML reports are written under `frontend/test-results/`
and `frontend/playwright-report/`. CI installs Chromium and its system dependencies
automatically and runs the checks from `frontend/`.

See the [frontend README](frontend/README.md) for application architecture,
features, scripts, persistence behavior, testing, and branch-protection setup.

## Backend and deployment

[`backend/`](backend/README.md) is a placeholder. The Spring Boot application and
root `compose.yaml` will be added in a later step.

The repository has one Git root. Frontend dependency versions and the existing
lockfile are preserved by this restructuring.
