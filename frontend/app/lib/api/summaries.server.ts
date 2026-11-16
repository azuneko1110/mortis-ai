import type { ApiClient } from "./client.server";
import { apiRequest } from "./client.server";
import {
  summary,
  summaryJobs,
  type SummaryMode,
} from "~/features/conversation-summary/model";
const base = (id: string) => `/api/v1/conversations/${encodeURIComponent(id)}`;
export const summariesApi = {
  get: (id: string, signal: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)(`${base(id)}/summary`, summary, { signal }),
  jobs: (id: string, signal: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)(
      `${base(id)}/summary-generations`,
      summaryJobs,
      { signal },
    ),
  edit: (
    id: string,
    version: number,
    text: string,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(`${base(id)}/summary`, summary, {
      method: "PUT",
      body: { version, text },
      signal,
    }),
  clear: (
    id: string,
    version: number,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(`${base(id)}/summary`, summary, {
      method: "DELETE",
      body: { version },
      signal,
    }),
  mode: (
    id: string,
    version: number,
    mode: SummaryMode,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(`${base(id)}/summary-settings`, summary, {
      method: "PUT",
      body: { version, mode },
      signal,
    }),
  generate: (
    id: string,
    requestId: string,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(
      `${base(id)}/summary-generations`,
      (v) => v,
      {
        method: "POST",
        body: { requestId },
        signal,
      },
    ),
};
