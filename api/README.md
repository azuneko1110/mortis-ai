# REST API contract

[`openapi.json`](openapi.json) is the backend's REST contract (OpenAPI 3.1), derived from the
Spring controllers. It is generated, committed, and checked on both sides, so the Java DTOs, the
frontend's runtime parsers and the frontend's e2e test fixture cannot drift apart unnoticed.

| Check | Where | Fails when |
| --- | --- | --- |
| `ApiContractIT` | backend integration tests | The controllers or their DTOs no longer match `openapi.json` |
| `pnpm api:check` | frontend CI | `frontend/app/lib/api/schema.generated.ts` is stale |
| `tests/api-contract.test.mjs` | `pnpm test` | The e2e REST fixture (`tests/support/backend.mjs`) answers differently from the spec |

## Changing the API

1. Change the controller or DTO.
2. Regenerate the spec from `backend/`:
   `./mvnw verify -Pintegration -Dit.test=ApiContractIT -Dapi.contract.update=true`
3. Regenerate the TypeScript types from `frontend/`: `pnpm api:types`
4. Update the frontend parser in `app/lib/api/` and the e2e fixture in
   `tests/support/backend.mjs`, then run `pnpm test`.
5. Commit all of it together; the `openapi.json` diff shows reviewers exactly what changed.

## What the spec says and does not say

- Response fields are **required**: Jackson writes every record field on every response. Fields
  annotated `@JsonInclude(NON_NULL/NON_EMPTY/NON_ABSENT)` are the exception and stay optional.
- Request fields are required only where validation (for example `@NotBlank`) requires them.
- Nullability is **not** recorded, because plain Java fields carry none. The contract test
  therefore accepts `null` for any field; the frontend parsers enforce which fields may be null.
- Nested types are named after their enclosing class (`MemoryService.Settings`), so same-named
  records in different classes stay distinct.
- Not typed precisely: the SSE event payloads of `POST …/generate` and the few endpoints that
  return a `Map` (`/api/auth/csrf`, `/api/auth/me`, `…/memory-capabilities`,
  `…/memory-embeddings/backfill`).

springdoc is a **test-scoped** backend dependency enabled only inside `ApiContractIT`; the
running application never serves a spec.
