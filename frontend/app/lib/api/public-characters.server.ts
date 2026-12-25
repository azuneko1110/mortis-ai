import { character, empty, isId } from "./models.ts";
import type { ApiClient } from "./client.server";
import {
  publicCards,
  publicCharacter,
} from "../../features/public-characters/model.ts";

const base = "/api/v1/public-characters";
const publication = (id: string) =>
  `/api/v1/characters/${encodeURIComponent(id)}/publication`;

export const publicCharactersApi = {
  page: (client: ApiClient, cursor: string | null, signal: AbortSignal) =>
    client.request(
      `${base}${cursor ? `?${new URLSearchParams({ cursor })}` : ""}`,
      publicCards,
      { signal },
    ),
  get: (client: ApiClient, id: string, signal: AbortSignal) =>
    client.request(`${base}/${encodeURIComponent(id)}`, publicCharacter, {
      signal,
    }),
  publish: (client: ApiClient, id: string, signal: AbortSignal) =>
    client.request(publication(id), character, { method: "PUT", signal }),
  unpublish: (client: ApiClient, id: string, signal: AbortSignal) =>
    client.request(publication(id), character, { method: "DELETE", signal }),
  copy: (client: ApiClient, id: string, signal: AbortSignal) =>
    client.request(`${base}/${encodeURIComponent(id)}/copies`, character, {
      method: "POST",
      signal,
      // Copies the portrait files too.
      timeout: 60000,
    }),
  /** Returns to the latest chat with an earlier copy, or creates both. */
  chat: (client: ApiClient, id: string, title: string, signal: AbortSignal) =>
    client.request(
      `${base}/${encodeURIComponent(id)}/chats`,
      (value) => {
        const chat = value as Record<string, unknown> | null;
        if (!isId(chat?.characterId) || !isId(chat.conversationId))
          throw new Error("Invalid public chat");
        return {
          characterId: chat.characterId,
          conversationId: chat.conversationId,
        };
      },
      { method: "POST", body: { title }, signal, timeout: 60000 },
    ),
  takeDown: (client: ApiClient, id: string, signal: AbortSignal) =>
    client.request(
      `/api/admin/public-characters/${encodeURIComponent(id)}`,
      empty,
      { method: "DELETE", signal },
    ),
};
