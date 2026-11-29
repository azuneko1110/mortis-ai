import { createContext, useContext, useState, type ReactNode } from "react";
import { chatStyleCookie, type ChatStyle } from "./chatStyle";

const ChatStyleContext = createContext<{
  style: ChatStyle;
  setStyle: (style: ChatStyle) => void;
}>({ style: "CLASSIC", setStyle: () => {} });

export function useChatStyle() {
  return useContext(ChatStyleContext);
}

/** The saved style is read from a cookie on the server, so SSR renders it directly. */
export function ChatStyleProvider({
  initial,
  children,
}: {
  initial: ChatStyle;
  children: ReactNode;
}) {
  const [style, setStyleState] = useState(initial);
  function setStyle(next: ChatStyle) {
    setStyleState(next);
    try {
      document.cookie = chatStyleCookie(
        next,
        window.location.protocol === "https:",
      );
    } catch {
      // The choice still applies for this visit.
    }
  }
  return (
    <ChatStyleContext.Provider value={{ style, setStyle }}>
      {children}
    </ChatStyleContext.Provider>
  );
}
