import { apiRequest } from "./client.server";
import { empty, list } from "./models";
import { memory, settings, type Category } from "~/features/memories/model";
const base = (id: string) => `/api/v1/characters/${encodeURIComponent(id)}`;
export const memoriesApi = {
  list: (id: string, signal: AbortSignal) =>
    apiRequest(`${base(id)}/memories`, list(memory), { signal }),
  settings: (id: string, signal: AbortSignal) =>
    apiRequest(`${base(id)}/memory-settings`, settings, { signal }),
  setSettings: (id: string, autoExtraction: boolean, signal: AbortSignal) =>
    apiRequest(`${base(id)}/memory-settings`, settings, {
      method: "PUT",
      body: { autoExtraction },
      signal,
    }),
  save: (
    id: string,
    memoryId: string | null,
    category: Category,
    content: string,
    conversationId: string | null,
    signal: AbortSignal,
  ) =>
    apiRequest(
      `${base(id)}/memories${memoryId ? `/${encodeURIComponent(memoryId)}` : ""}`,
      memory,
      {
        method: memoryId ? "PUT" : "POST",
        body: { category, content, conversationId },
        signal,
      },
    ),
  delete: (id: string, memoryId: string, signal: AbortSignal) =>
    apiRequest(`${base(id)}/memories/${encodeURIComponent(memoryId)}`, empty, {
      method: "DELETE",
      signal,
    }),
};
