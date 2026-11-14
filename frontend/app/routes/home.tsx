import type { Route } from "./+types/home";
import { ChatPanel } from "~/features/chat/ChatPanel";
import { messagesApi } from "~/lib/api/messages.server";
import { ApiError, safeError } from "~/lib/api/client.server";
import { isId } from "~/lib/api/models";
import type { ChatMessage } from "~/features/chat/types/chat";
import type { UiError } from "~/lib/api/types";

export async function loader({ request }: Route.LoaderArgs) {
  const id = new URL(request.url).searchParams.get("conversation");
  if (!id)
    return {
      conversationId: null,
      messages: [] as ChatMessage[],
      error: null as UiError | null,
    };
  try {
    if (!isId(id)) throw new ApiError("notFound", 404);
    return {
      conversationId: id,
      messages: await messagesApi.list(id, request.signal),
      error: null as UiError | null,
    };
  } catch (error) {
    return {
      conversationId: id,
      messages: [] as ChatMessage[],
      error: safeError(error),
    };
  }
}
export default function Home() {
  return <ChatPanel />;
}
