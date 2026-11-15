import { conversationsApi } from "~/lib/api/conversations.server";
import { optionalPortraits } from "~/lib/api/portraits.server";
import type { PortraitView } from "~/features/portraits/model";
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
      portraits: null as PortraitView | null,
      messages: [] as ChatMessage[],
      error: null as UiError | null,
    };
  try {
    if (!isId(id)) throw new ApiError("notFound", 404);
    const [messages, conversation] = await Promise.all([
      messagesApi.list(id, request.signal),
      conversationsApi.get(id, request.signal).catch(() => null),
    ]);
    return {
      conversationId: id,
      portraits: conversation?.characterId
        ? await optionalPortraits(conversation.characterId, request.signal)
        : null,
      messages,
      error: null as UiError | null,
    };
  } catch (error) {
    return {
      conversationId: id,
      messages: [] as ChatMessage[],
      portraits: null as PortraitView | null,
      error: safeError(error),
    };
  }
}
export default function Home() {
  return <ChatPanel />;
}
