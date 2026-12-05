import { protectedLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { conversationsApi } from "~/lib/api/conversations.server";
import { optionalPortraits } from "~/lib/api/portraits.server";
import { stateApi } from "~/lib/api/character-state.server";
import type { StateView } from "~/features/character-state/model";
import { redirect } from "react-router";
import type { Route } from "./+types/home";
import { ChatPanel } from "~/features/chat/ChatPanel";
import { archiveApi } from "~/lib/api/chat-archive.server";
import { ApiAuthError, ApiError, safeError } from "~/lib/api/client.server";
import { isId } from "~/lib/api/models";
import type { ChatMessage } from "~/features/chat/types/chat";
import type { UiError } from "~/lib/api/types";

export async function loader({ request }: Route.LoaderArgs) {
  return protectedLoader(request, async (client) => {
    const params = new URL(request.url).searchParams;
    const id = params.get("conversation");
    if (!id) throw redirect("/characters");
    const target = params.get("message");
    const windowParams = new URLSearchParams();
    for (const [key, value] of [
      ["target", target],
      ["before", params.get("before")],
      ["after", params.get("after")],
    ])
      if (value) windowParams.set(key!, value);
    let conversationMissing = false;
    try {
      if (!isId(id)) throw new ApiError("notFound", 404);
      const [history, detail] = await Promise.allSettled([
        archiveApi.window(id, windowParams, request.signal, client),
        conversationsApi.get(id, request.signal, client),
      ]);
      // An anchored history request can also return 404 for a missing message.
      // Only the conversation read or an unanchored window establishes deletion.
      conversationMissing =
        (detail.status === "rejected" &&
          safeError(detail.reason).kind === "notFound") ||
        (!windowParams.size &&
          history.status === "rejected" &&
          safeError(history.reason).kind === "notFound");
      if (conversationMissing) throw new ApiError("notFound", 404);
      if (history.status === "rejected") throw history.reason;
      if (detail.status === "rejected" && detail.reason instanceof ApiAuthError)
        throw detail.reason;
      const conversation = detail.status === "fulfilled" ? detail.value : null;
      const characterId = conversation?.characterId;
      // Mood theming is decoration: a failed state read leaves the chat neutral.
      const [portraits, state] = characterId
        ? await Promise.all([
            optionalPortraits(characterId, request.signal, client),
            stateApi
              .get(characterId, request.signal, client)
              .catch((error: unknown) => {
                if (error instanceof ApiAuthError) throw error;
                return null;
              }),
          ])
        : [null, null];
      return {
        conversationMissing,
        conversationId: id,
        characterId,
        portraits,
        state: state as StateView | null,
        ...history.value,
        target,
        browsing: windowParams.size > 0,
        error: null as UiError | null,
      };
    } catch (error) {
      return {
        conversationMissing,
        conversationId: id,
        characterId: undefined,
        target,
        hasOlder: false,
        hasNewer: false,
        browsing: windowParams.size > 0,
        messages: [] as ChatMessage[],
        portraits: null,
        state: null as StateView | null,
        error: safeError(error),
      };
    }
  });
}
export default function Home() {
  return <ChatPanel />;
}
