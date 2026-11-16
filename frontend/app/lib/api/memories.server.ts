import type { ApiClient } from "./client.server";
import { ApiError, apiRequest } from "./client.server";
import { empty, list } from "./models";
import {
  memory,
  settings,
  capabilities,
  type ExtractionMode,
  type Category,
} from "~/features/memories/model";
const base = (id: string) => `/api/v1/characters/${encodeURIComponent(id)}`;
export const memoriesApi = {
  capabilities: (id: string, signal: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)(
      `${base(id)}/memory-capabilities`,
      capabilities,
      { signal },
    ),
  backfill: async (id: string, signal: AbortSignal, client?: ApiClient) => {
    const accepted = await (client?.request ?? apiRequest)(
      `${base(id)}/memory-embeddings/backfill`,
      (value) => {
        if (
          !value ||
          typeof value !== "object" ||
          !("accepted" in value) ||
          typeof value.accepted !== "boolean"
        )
          throw new Error("Invalid backfill response");
        return value.accepted;
      },
      { method: "POST", signal },
    );
    if (!accepted) throw new ApiError("busy", 409);
    return null;
  },
  extract: (
    id: string,
    requestId: string,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(
      `${base(id)}/memory-extractions`,
      () => null,
      {
        method: "POST",
        body: { requestId },
        signal,
      },
    ),
  list: (id: string, signal: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)(`${base(id)}/memories`, list(memory), {
      signal,
    }),
  settings: (id: string, signal: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)(`${base(id)}/memory-settings`, settings, {
      signal,
    }),
  setSettings: (
    id: string,
    extractionMode: ExtractionMode,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(`${base(id)}/memory-settings`, settings, {
      method: "PUT",
      body: { extractionMode },
      signal,
    }),
  save: (
    id: string,
    memoryId: string | null,
    category: Category,
    content: string,
    conversationId: string | null,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(
      `${base(id)}/memories${memoryId ? `/${encodeURIComponent(memoryId)}` : ""}`,
      memory,
      {
        method: memoryId ? "PUT" : "POST",
        body: { category, content, conversationId },
        signal,
      },
    ),
  delete: (
    id: string,
    memoryId: string,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(
      `${base(id)}/memories/${encodeURIComponent(memoryId)}`,
      empty,
      {
        method: "DELETE",
        signal,
      },
    ),
};
