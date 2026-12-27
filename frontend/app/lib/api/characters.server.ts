import type { ApiClient } from "./client.server";
import { apiRequest } from "./client.server.ts";
import { character, list, empty } from "./models.ts";
import type { CharacterInput } from "../../features/characters/types/character";
// Form initial values can originate from response DTOs. Never forward metadata.
const requestBody = ({
  name,
  description,
  avatar,
  personality,
  systemPrompt,
  exampleDialogues,
  initiative,
  expressionStyle,
  responseLength,
  internalMonologueEnabled,
}: CharacterInput): CharacterInput => ({
  name,
  description,
  avatar,
  personality,
  systemPrompt,
  exampleDialogues,
  initiative,
  expressionStyle,
  responseLength,
  internalMonologueEnabled,
});
export const charactersApi = {
  list: (signal?: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)("/api/v1/characters", list(character), {
      signal,
    }),
  get: (id: string, signal?: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)(
      `/api/v1/characters/${encodeURIComponent(id)}`,
      character,
      {
        signal,
      },
    ),
  create: (input: CharacterInput, signal?: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)("/api/v1/characters", character, {
      method: "POST",
      body: {
        ...requestBody(input),
        initialRelationship: input.initialRelationship,
      },
      signal,
    }),
  update: (
    id: string,
    input: CharacterInput,
    signal?: AbortSignal,
    client?: ApiClient,
    expectedUpdatedAt?: string,
  ) =>
    (client?.request ?? apiRequest)(
      `/api/v1/characters/${encodeURIComponent(id)}`,
      character,
      {
        method: "PUT",
        body: { ...requestBody(input), expectedUpdatedAt },
        signal,
      },
    ),
  delete: (id: string, signal?: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)(
      `/api/v1/characters/${encodeURIComponent(id)}`,
      empty,
      {
        method: "DELETE",
        signal,
      },
    ),
};
