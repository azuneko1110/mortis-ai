import type { ApiClient } from "./client.server";
import { apiRequest } from "./client.server";
import {
  stateView,
  evaluations,
  type StateInput,
  type Versions,
} from "~/features/character-state/model";
const base = (id: string) =>
  `/api/v1/characters/${encodeURIComponent(id)}/state`;
export const stateApi = {
  get: (id: string, signal: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)(base(id), stateView, { signal }),
  refresh: (id: string, signal: AbortSignal, client: ApiClient) =>
    client.request(
      base(id) + "/refresh",
      (value) => {
        if (
          !value ||
          typeof value !== "object" ||
          !("state" in value) ||
          !("pending" in value) ||
          typeof value.pending !== "boolean"
        )
          throw new Error("Invalid state refresh");
        return { state: stateView(value.state), pending: value.pending };
      },
      { signal },
    ),
  jobs: (id: string, signal: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)(`${base(id)}/evaluations`, evaluations, {
      signal,
    }),
  save: (
    id: string,
    input: StateInput,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(base(id), stateView, {
      method: "PUT",
      body: input,
      signal,
    }),
  reset: (
    id: string,
    input: Versions,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(`${base(id)}/reset`, stateView, {
      method: "POST",
      body: input,
      signal,
    }),
  endRomance: (
    id: string,
    input: Versions,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(`${base(id)}/romance/end`, stateView, {
      method: "POST",
      body: input,
      signal,
    }),
  evaluate: (
    id: string,
    requestId: string,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(
      `${base(id)}/evaluations`,
      (value) => value,
      {
        method: "POST",
        body: { requestId },
        signal,
      },
    ),
};
