import type { ApiClient } from "./client.server";
import {
  detail,
  summaries,
  resolution,
  type Operation,
} from "~/features/character-events/model";
const base = (id: string) =>
  `/api/v1/characters/${encodeURIComponent(id)}/events`;
export const eventsApi = {
  list: (id: string, signal: AbortSignal, client: ApiClient) =>
    client.request(base(id), summaries, { signal }),
  get: (id: string, eventId: string, signal: AbortSignal, client: ApiClient) =>
    client.request(`${base(id)}/${encodeURIComponent(eventId)}`, detail, {
      signal,
    }),
  submit: (
    id: string,
    input: Operation,
    signal: AbortSignal,
    client: ApiClient,
  ) => {
    const { eventId, ...body } = input;
    const path = `${base(id)}/${encodeURIComponent(eventId)}/${input.choiceId === undefined ? "start" : "choices"}`;
    return input.choiceId === undefined
      ? client.request(path, detail, { method: "POST", body, signal })
      : client.request(path, resolution, { method: "POST", body, signal });
  },
};
