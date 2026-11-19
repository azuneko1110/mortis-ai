import type { ApiClient } from "./client.server";
import {
  detail,
  invitation,
  object,
  summaries,
  resolution,
  type Operation,
} from "~/features/character-events/model";
const base = (id: string) =>
  `/api/v1/characters/${encodeURIComponent(id)}/events`;
export const eventsApi = {
  pendingInvitation: (id: string, signal: AbortSignal, client: ApiClient) =>
    client.request(
      `${base(id)}/invitations`,
      (value) => {
        if (!object(value)) throw new Error("Invalid invitation response");
        return invitation(value.invitation);
      },
      { signal },
    ),
  dismissInvitation: (
    id: string,
    invitationId: string,
    signal: AbortSignal,
    client: ApiClient,
  ) =>
    client.request(
      `${base(id)}/invitations/${encodeURIComponent(invitationId)}/dismiss`,
      invitation,
      { method: "POST", body: {}, signal },
    ),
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
    if (input.invitationId)
      return client.request(
        `${base(id)}/invitations/${encodeURIComponent(input.invitationId)}/accept`,
        detail,
        { method: "POST", body: {}, signal },
      );
    const { eventId, ...body } = input;
    const path = `${base(id)}/${encodeURIComponent(eventId)}/${input.choiceId === undefined ? "start" : "choices"}`;
    return input.choiceId === undefined
      ? client.request(path, detail, { method: "POST", body, signal })
      : client.request(path, resolution, { method: "POST", body, signal });
  },
};
