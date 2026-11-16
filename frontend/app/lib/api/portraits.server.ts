import type { ApiClient } from "./client.server";
import { ApiAuthError, apiRequest } from "./client.server.ts";
import { empty } from "./models.ts";
import {
  portrait,
  portraitView,
  type PortraitSlot,
} from "../../features/portraits/model.ts";
const base = (id: string) => `/api/v1/characters/${encodeURIComponent(id)}`;
export const portraitsApi = {
  get: (id: string, signal: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)(`${base(id)}/portraits`, portraitView, {
      signal,
    }),
  upload: (
    id: string,
    slot: PortraitSlot,
    file: File,
    signal: AbortSignal,
    client?: ApiClient,
  ) => {
    const form = new FormData();
    form.set("file", file);
    return (client?.request ?? apiRequest)(
      `${base(id)}/portraits/${slot}`,
      portrait,
      {
        method: "POST",
        form,
        signal,
        timeout: 30000,
      },
    );
  },
  delete: (
    id: string,
    slot: PortraitSlot,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(`${base(id)}/portraits/${slot}`, empty, {
      method: "DELETE",
      signal,
    }),
  settings: (
    id: string,
    enabled: boolean,
    signal: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(
      `${base(id)}/portrait-settings`,
      portraitView,
      {
        method: "PUT",
        body: { expressionVariantsEnabled: enabled },
        signal,
      },
    ),
};
export async function optionalPortraits(
  id: string,
  signal: AbortSignal,
  client?: ApiClient,
) {
  try {
    return await portraitsApi.get(id, signal, client);
  } catch (error) {
    if (error instanceof ApiAuthError) throw error;
    return null;
  }
}
