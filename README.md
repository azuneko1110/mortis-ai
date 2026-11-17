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

Character-scoped long-term memory is available from each character detail page.
See the [memory guide](backend/README.md#character-memory) for manual CRUD, opt-in extraction,
privacy controls, limits, and testing.

Step 10 adds optional [semantic memory and explicit LLM extraction](backend/README.md#character-memory).
Local PostgreSQL remains version 17, now using the matching pgvector image and
the existing named volume. Both features remain opt-in.

Step 11 adds [fictional relationship and mood controls](backend/README.md#relationship-and-mood).
Stable personality remains authoritative; optional paid state evaluation is manual
and separately opt-in.

Step 12 adds [conversation-scoped rolling summaries](backend/README.md#conversation-summaries-and-optional-job-lifecycle),
with explicit paid generation, recent complete turns and separate summary controls.
Original messages and character memories remain intact.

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

The backend uses Spring Boot 4.1.2, JDK 25 LTS, and PostgreSQL 17 with pgvector.
Follow the [backend local setup](backend/README.md#local-development-setup) and
[explicit installation/upgrade procedure](backend/README.md#postgresql-and-flyway-migrations)
before starting it. Preserve coordinated database/portrait backups for existing data.
Startup validates the installed schema; it does not automatically run migrations.

The API defaults to <http://127.0.0.1:8080>; PostgreSQL is loopback-only in Compose
and persists in a named volume. Local HTTP authentication requires the documented
loopback-only cookie override. Keep production Secure cookies and HTTPS.

From `backend/`, run `./mvnw test` for unit/MVC tests or
`./mvnw verify -Pintegration` for disposable PostgreSQL integration tests (Docker
required). The [backend README](backend/README.md) covers environment variables,
architecture, API contracts, installation, backup/recovery, testing, and operations.

For real replies, set `LLM_PROVIDER=openai` and `OPENAI_API_KEY`, or
`LLM_PROVIDER=xai` and `XAI_API_KEY`, in the root `.env`. Export it and restart
the backend. OpenAI remains the default; the unused provider needs no key.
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

The repository has one Git root. Frontend dependency versions and the existing
lockfile are preserved by this restructuring.

The separate [production Docker foundation](deploy/README.md) describes images,
private networking, explicit database installation, storage, isolated startup
verification, and remaining release checks. It does not change the local
development Compose workflow.

Step 15 adds [character Lorebooks](backend/README.md#authored-lore): authored fictional knowledge,
deterministic keyword/ALWAYS activation and a server-side preview, without extra
chat or embedding calls.

Step 16 adds optional [character portraits](backend/README.md#portrait-storage-and-maintenance) and
opt-in mood variants in the existing small avatars. Private local storage and
server-validated uploads require no AI requests.

Step 17 adds [chat search and conversation export](backend/README.md#search-portraits-and-export):
literal multilingual search, direct historical-message navigation, and complete
Markdown/versioned JSON downloads without additional inference.
