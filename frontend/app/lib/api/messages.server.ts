import { apiRequest } from "./client.server";
import { message, list } from "./models";
export const messagesApi = {
  list: (id: string, signal?: AbortSignal) =>
    apiRequest(
      `/api/v1/conversations/${encodeURIComponent(id)}/messages`,
      list(message),
      { signal },
    ),
};
