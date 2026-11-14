import { apiRequest } from "./client.server";
import { message, list } from "./models";
export const messagesApi = {
  list: (id: string, signal?: AbortSignal) =>
    apiRequest(
      `/api/v1/conversations/${encodeURIComponent(id)}/messages`,
      list(message),
      { signal },
    ),
  create: (
    id: string,
    content: string,
    role: "user" | "assistant",
    signal?: AbortSignal,
  ) =>
    apiRequest(
      `/api/v1/conversations/${encodeURIComponent(id)}/messages`,
      message,
      {
        method: "POST",
        body: { content, role: role === "user" ? "USER" : "ASSISTANT" },
        signal,
      },
    ),
};
