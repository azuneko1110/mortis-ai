# Mortis AI

Mortis AI is an AI companion / chatbot project. This repository separates the
working frontend from the independent Spring Boot persistence API.

> Backend startup requires completed explicit database installation and validated
> ownership/session migrations. See the [backend setup and maintenance guide](backend/README.md).
> The frontend uses Spring sessions, same-origin authentication routes, and CSRF protection.

```text
mortis-ai/
├── frontend/       React Router v7 application, tooling, and tests
├── backend/        Java 25 LTS / Spring Boot REST API and Maven Wrapper
├── compose.yaml    Local PostgreSQL 17 with a persistent named volume
├── deploy/         Production Docker foundation (isolated startup verified)
├── .env.example    Database/application environment template
├── .github/        Repository-wide GitHub Actions workflows
├── .gitignore     Ignore rules for the entire repository
└── README.md
```

The application runs locally with streamed OpenAI or xAI Grok responses, character and
conversation management, PostgreSQL persistence, and English/Simplified Chinese UI. It uses React, strict TypeScript, Tailwind CSS v4, and i18next.

Backend feature guides:

- [Character memory and optional semantic retrieval](backend/README.md#character-memory) and [authored lore](backend/README.md#authored-lore)
- [Relationship state, progression and reset](backend/CONVERSATION_PROGRESSION.md#relationship-state-persistence-and-lifecycle)
- [Conversation summaries](backend/README.md#conversation-summaries-and-optional-job-lifecycle), [portraits](backend/README.md#portrait-storage-and-maintenance), and [chat search and export](backend/README.md#search-portraits-and-export)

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
<http://localhost:5173>. Start PostgreSQL and Spring Boot as described below first.
The frontend server uses `BACKEND_API_URL` (default `http://127.0.0.1:8080`);
copy `frontend/.env.example` to `frontend/.env` to override it during development.
For the production server, export it in the shell before `pnpm start`.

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
<http://127.0.0.1:4173>, and stops it after testing. It uses an isolated in-memory REST fixture on port 4199; keep both ports free. Failure
screenshots, traces, and HTML reports are written under `frontend/test-results/`
and `frontend/playwright-report/`. CI installs Chromium and its system dependencies
automatically and runs the checks from `frontend/`.

See the [frontend README](frontend/README.md) for application architecture,
features, scripts, persistence behavior, testing, and branch-protection setup.

## Run the backend

The backend uses Spring Boot 4.2.0 and PostgreSQL 17 with pgvector.
Install JDK 25, Docker Compose, Python 3.9+ and Make. Configure the root `.env`
from `.env.example`, then run `make dev`. It starts local PostgreSQL, prepares
the schema, and runs the backend. On the first run it prompts for the initial
administrator. Subsequent runs back up the database and portraits before
applying pending SQL. See the [local setup](backend/README.md#local-development-setup)
and the [production migration release procedure](deploy/PRODUCTION_UPDATE.md#release-with-database-migrations).

The API defaults to <http://127.0.0.1:8080>; PostgreSQL is loopback-only in Compose
and persists in a named volume. Local HTTP authentication requires the documented
loopback-only cookie override. Keep production Secure cookies and HTTPS.

From `backend/`, run `./mvnw test` for unit/MVC tests or
`./mvnw verify -Pintegration` for disposable PostgreSQL integration tests (Docker
required). The [backend README](backend/README.md) covers environment variables,
architecture, API contracts, installation, backup/recovery, testing, and operations.

For real replies, set `LLM_PROVIDER=openai` and `OPENAI_API_KEY`,
`LLM_PROVIDER=xai` and `XAI_API_KEY`, or `LLM_PROVIDER=anthropic` and
`ANTHROPIC_API_KEY` (Claude, default model `claude-opus-5-5`), in the root `.env`.
Export it and restart the backend. OpenAI remains the default; the unused providers need no key.
CRUD and legacy import remain usable without a key. Provider API
usage may incur charges; no paid calls are made by automated tests. See the
[streaming setup and contract](backend/README.md#conversation-and-ai-generation) for configuration, limits,
Stop/Retry behavior, and verification.

The React Router server connects loaders and actions to these APIs through a
server-only typed client. Characters, conversations, and messages persist in
PostgreSQL; browser preferences remain local. Existing LocalStorage chat snapshots
are untouched and are not imported automatically. See the
[frontend architecture reference](frontend/README.md#react-router-ssr-architecture) for architecture, isolated
full-stack testing and known limitations. Visit `/import` directly
for the [preview-and-confirm legacy import](frontend/README.md#legacy-import-and-compatibility).
Assistant generation and persistence now belong to Spring Boot. Existing imported
assistant messages remain historical prototype data. Session authentication and
owner-scoped access protect the APIs; keep Java and PostgreSQL private.

The separate [production Docker foundation](deploy/README.md) describes images,
private networking, explicit database installation, storage, isolated startup
verification, and remaining release checks. It does not change the local
development Compose workflow.

## License and security

Mortis AI is released under the [MIT License](LICENSE). Please report security
issues privately as described in [SECURITY.md](SECURITY.md).
