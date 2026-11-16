# Mortis AI

Mortis AI is an AI companion / chatbot project. This repository separates the
working frontend from the independent Spring Boot persistence API.

> Authentication Phase 2B secures the backend and requires an explicit database
> upgrade. See [the backend authentication guide](backend/AUTH_PHASE_2B.md).
> Frontend session/login integration is deferred to Phase 2C; the current frontend
> cannot use the secured API anonymously.

```text
mortis-ai/
├── frontend/       React Router v7 application, tooling, and tests
├── backend/        Java 25 LTS / Spring Boot REST API and Maven Wrapper
├── compose.yaml    Local PostgreSQL 17 with a persistent named volume
├── .env.example    Database/application environment template
├── .github/        Repository-wide GitHub Actions workflows
├── .gitignore     Ignore rules for the entire repository
└── README.md
```

The application runs locally with streamed OpenAI or xAI Grok responses, character and
conversation management, PostgreSQL persistence, and English/Simplified Chinese UI. It uses React, strict TypeScript, Tailwind CSS v4, and i18next.

Character-scoped long-term memory is available from each character detail page.
See the [memory guide](backend/MEMORY.md) for manual CRUD, opt-in extraction,
privacy controls, limits, and testing.

Step 10 adds optional [semantic memory and explicit LLM extraction](backend/SEMANTIC_MEMORY.md).
Local PostgreSQL remains version 17, now using the matching pgvector image and
the existing named volume. Both features remain opt-in.

Step 11 adds [fictional relationship and mood controls](backend/CHARACTER_STATE.md).
Stable personality remains authoritative; optional paid state evaluation is manual
and separately opt-in.

Step 12 adds [conversation-scoped rolling summaries](backend/CONVERSATION_SUMMARIES.md),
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

The backend uses Spring Boot 4.1.2 with JDK 25 LTS and PostgreSQL 17. Start Docker
Desktop/the Docker daemon. From the repository root:

```sh
cp .env.example .env
# Edit .env and set your own DB_PASSWORD before proceeding.
set -a
. ./.env
set +a
docker compose up -d --wait postgres
cd backend
./mvnw spring-boot:run
```

The API binds to <http://127.0.0.1:8080> and provides character, conversation, and
message endpoints under `/api/v1`. PostgreSQL binds to localhost only and stores
data in a named Docker volume. Flyway migrates the database; Hibernate validates
the schema. Stop PostgreSQL from the root with `docker compose stop postgres`.

From `backend/`, run `./mvnw test` for unit/MVC tests, and
`./mvnw verify -Pintegration` for the full application and PostgreSQL integration
suite (requires Docker). See the [backend README](backend/README.md) for Java
setup, environment variables, migrations, API contracts, curl examples, and
troubleshooting.

For real replies, set `LLM_PROVIDER=openai` and `OPENAI_API_KEY`, or
`LLM_PROVIDER=xai` and `XAI_API_KEY`, in the root `.env`. Export it and restart
the backend. OpenAI remains the default; the unused provider needs no key.
CRUD and legacy import remain usable without a key. Provider API
usage may incur charges; no paid calls are made by automated tests. See the
[streaming setup and contract](backend/STREAMING.md) for configuration, limits,
Stop/Retry behavior, and verification.

The React Router server connects loaders and actions to these APIs through a
server-only typed client. Characters, conversations, and messages persist in
PostgreSQL; browser preferences remain local. Existing LocalStorage chat snapshots
are untouched and are not imported automatically. See the
[Step 7 integration notes](frontend/INTEGRATION.md) for architecture, isolated
full-stack testing and known limitations. Visit `/import` directly
for the [Step 7.1 preview-and-confirm legacy import](frontend/LEGACY_IMPORT.md).
Assistant generation and persistence now belong to Spring Boot. Existing imported
assistant messages remain historical prototype data. Authentication is not included;
keep both servers on loopback.

The repository has one Git root. Frontend dependency versions and the existing
lockfile are preserved by this restructuring.

Step 15 adds [character Lorebooks](backend/LOREBOOK.md): authored fictional knowledge,
deterministic keyword/ALWAYS activation and a server-side preview, without extra
chat or embedding calls.

Step 16 adds optional [character portraits](backend/CHARACTER_PORTRAITS.md) and
opt-in mood variants in the existing small avatars. Private local storage and
server-validated uploads require no AI requests.

Step 17 adds [chat search and conversation export](backend/CHAT_SEARCH_EXPORT.md):
literal multilingual search, direct historical-message navigation, and complete
Markdown/versioned JSON downloads without additional inference.
