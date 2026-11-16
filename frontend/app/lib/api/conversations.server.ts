import type { ApiClient } from "./client.server";
import { apiRequest } from "./client.server";
import { conversation, list, empty } from "./models";
export const conversationsApi = {
  list: (signal?: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)(
      "/api/v1/conversations",
      list(conversation),
      { signal },
    ),
  get: (id: string, signal?: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)(
      `/api/v1/conversations/${encodeURIComponent(id)}`,
      conversation,
      { signal },
    ),
  create: (
    title: string,
    characterId: string | null,
    signal?: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)("/api/v1/conversations", conversation, {
      method: "POST",
      body: { title, characterId },
      signal,
    }),
  rename: (
    id: string,
    title: string,
    signal?: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(
      `/api/v1/conversations/${encodeURIComponent(id)}`,
      conversation,
      { method: "PUT", body: { title }, signal },
    ),
  delete: (id: string, signal?: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)(
      `/api/v1/conversations/${encodeURIComponent(id)}`,
      empty,
      {
        method: "DELETE",
        signal,
      },
    ),
};
