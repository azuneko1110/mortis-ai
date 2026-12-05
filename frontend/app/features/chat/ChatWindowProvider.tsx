import { createContext, useEffect, useState, type ReactNode } from "react";
import { useRouteLoaderData } from "react-router";
import type { loader } from "~/routes/home";
import { useConversations } from "../conversations/ConversationProvider";
import { useProtectedSession } from "~/lib/auth/ProtectedSession";
import { resourceFetch } from "~/lib/auth/response.client";
import { instantKey } from "~/lib/api/instant";
import type { UiError } from "~/lib/api/types";
import type { ChatMessage } from "./types/chat";
import type { GenerationStream } from "../conversations/hooks/useGeneration";
import type { PortraitView } from "../portraits/model";

interface MessageWindow {
  messages: ChatMessage[];
  hasOlder: boolean;
  hasNewer: boolean;
}
interface LoadedWindow extends MessageWindow {
  characterId?: string | null;
  portraits: PortraitView | null;
  conversationId: string;
  conversationMissing: boolean;
  browsing: boolean;
  error: UiError | null;
}

const empty: LoadedWindow = {
  conversationId: "",
  conversationMissing: false,
  portraits: null,
  browsing: false,
  error: null,
  messages: [],
  hasOlder: false,
  hasNewer: false,
};
export const ChatWindowContext = createContext<{
  window: MessageWindow;
  portraits: PortraitView | null;
  error: UiError | null;
}>({ window: empty, portraits: null, error: null });

function isNewer(message: ChatMessage, window: MessageWindow) {
  const last = window.messages.at(-1);
  return !last || instantKey(message.createdAt) > instantKey(last.createdAt);
}

// Remember confirmed messages between successive sends, including when the
// previous window read is slow. The server serializes message timestamps.
function appendConfirmed(
  window: MessageWindow,
  stream?: GenerationStream,
): MessageWindow {
  const added = [stream?.user, stream?.assistant].filter(
    (message): message is ChatMessage => !!message && isNewer(message, window),
  );
  if (!added.length) return window;
  const messages = [...window.messages, ...added];
  return {
    messages: messages.slice(-100),
    hasOlder: window.hasOlder || messages.length > 100,
    hasNewer: false,
  };
}

/** Historical pages always use the route's own window and cursors. */
export function ChatWindowProvider({ children }: { children: ReactNode }) {
  const history: LoadedWindow =
    useRouteLoaderData<typeof loader>("routes/home") ?? empty;
  const stream = useConversations().streams[history.conversationId];
  const scope = useProtectedSession()?.signal;
  const live =
    history.browsing || history.conversationMissing ? undefined : stream;
  const confirmed = live?.assistant ?? live?.user;
  const [snapshot, setSnapshot] = useState<{
    base: LoadedWindow;
    portraits: PortraitView | null;
    confirmed?: ChatMessage;
    window: MessageWindow;
    error: UiError | null;
  }>({
    base: history,
    portraits: history.portraits,
    window: history,
    error: history.error,
  });
  if (
    snapshot.base !== history ||
    (confirmed && confirmed !== snapshot.confirmed)
  ) {
    const samePage = snapshot.base === history;
    setSnapshot({
      base: history,
      confirmed,
      portraits: samePage ? snapshot.portraits : history.portraits,
      window: appendConfirmed(samePage ? snapshot.window : history, live),
      error: samePage ? snapshot.error : history.error,
    });
  }
  useEffect(() => {
    if (!confirmed || history.error || !isNewer(confirmed, history)) return;
    const controller = new AbortController();
    const signal = scope
      ? AbortSignal.any([scope, controller.signal])
      : controller.signal;
    function reconcile(
      window: (MessageWindow & { portraits?: PortraitView | null }) | null,
      error: UiError | null,
    ) {
      if (signal.aborted) return;
      setSnapshot((previous) =>
        previous.base === history && previous.confirmed === confirmed
          ? {
              ...previous,
              window: window ?? previous.window,
              portraits: window?.portraits ?? previous.portraits,
              error,
            }
          : previous,
      );
    }
    async function refresh() {
      try {
        const query =
          confirmed?.role === "assistant" && history.characterId
            ? `?portraits=${encodeURIComponent(history.characterId)}`
            : "";
        const response = await resourceFetch(
          `/resources/conversations/${encodeURIComponent(history.conversationId)}/window${query}`,
          { signal },
        );
        const result = await response.json();
        if (response.ok) reconcile(result, null);
        else reconcile(null, result.error ?? { kind: "unavailable" });
      } catch {
        reconcile(null, { kind: "network" });
      }
    }
    void refresh();
    return () => controller.abort();
  }, [history, confirmed, scope]);
  return (
    <ChatWindowContext.Provider value={snapshot}>
      {children}
    </ChatWindowContext.Provider>
  );
}
