import type { ApiClient } from "./client.server";
import { apiRequest } from "./client.server.ts";
import { list, empty } from "./models.ts";
import {
  loreEntry,
  preview,
  type LoreInput,
} from "../../features/lore/model.ts";
const base = (id: string) =>
  `/api/v1/characters/${encodeURIComponent(id)}/lore`;
export const loreApi = {
  list: (id: string, signal: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)(base(id), list(loreEntry), { signal }),
  get: (id: string, entry: string, signal: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)(
      `${base(id)}/${encodeURIComponent(entry)}`,
      loreEntry,
      {
        signal,
      },
    ),
  save: (
    id: string,
    entry: string | null,
    input: LoreInput,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(
      `${base(id)}${entry ? `/${encodeURIComponent(entry)}` : ""}`,
      loreEntry,
      { method: entry ? "PUT" : "POST", body: input, signal },
    ),
  delete: (
    id: string,
    entry: string,
    version: number,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(
      `${base(id)}/${encodeURIComponent(entry)}?version=${version}`,
      empty,
      { method: "DELETE", signal },
    ),
  preview: (
    id: string,
    message: string,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(`${base(id)}/preview`, preview, {
      method: "POST",
      body: { message },
      signal,
    }),
};
