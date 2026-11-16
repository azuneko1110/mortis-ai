import type { ApiClient } from "./client.server";
import { apiRequest } from "./client.server";
import { list, message } from "./models";
import { searchPage } from "~/features/chat-archive/model";
export const archiveApi = {
  search: (params: URLSearchParams, signal?: AbortSignal, client?: ApiClient) =>
    (client?.request ?? apiRequest)(
      `/api/v1/messages/search?${params}`,
      searchPage,
      { signal },
    ),
  window: (
    id: string,
    params: URLSearchParams,
    signal?: AbortSignal,
    client?: ApiClient,
  ) =>
    (client?.request ?? apiRequest)(
      `/api/v1/conversations/${id}/messages/window?${params}`,
      (value: unknown) => {
        const v = value as {
          messages: unknown;
          hasOlder: boolean;
          hasNewer: boolean;
        };
        if (
          !v ||
          typeof v.hasOlder !== "boolean" ||
          typeof v.hasNewer !== "boolean"
        )
          throw new Error("Invalid window");
        const messages = list(message)(v.messages);
        if (messages.length > 100) throw new Error("Invalid window");
        return { messages, hasOlder: v.hasOlder, hasNewer: v.hasNewer };
      },
      { signal },
    ),
};
