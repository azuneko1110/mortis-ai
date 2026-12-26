import { createContext, useContext, useState, type ReactNode } from "react";
import {
  defaultTheme,
  defaultUserBubble,
  themeCookie,
  userBubbleCookie,
  type Theme,
  type UserBubble,
} from "./theme";

const ThemeContext = createContext<{
  theme: Theme;
  setTheme: (theme: Theme) => void;
  userBubble: UserBubble;
  setUserBubble: (userBubble: UserBubble) => void;
}>({
  theme: defaultTheme,
  setTheme: () => {},
  userBubble: defaultUserBubble,
  setUserBubble: () => {},
});

export function useTheme() {
  return useContext(ThemeContext);
}

/** The saved colors are read from cookies on the server, so the first paint has them. */
export function ThemeProvider({
  initialTheme,
  initialUserBubble,
  children,
}: {
  initialTheme: Theme;
  initialUserBubble: UserBubble;
  children: ReactNode;
}) {
  const [theme, setThemeState] = useState(initialTheme);
  const [userBubble, setUserBubbleState] = useState(initialUserBubble);
  function setTheme(next: Theme) {
    setThemeState(next);
    save((secure) => themeCookie(next, secure));
  }
  function setUserBubble(next: UserBubble) {
    setUserBubbleState(next);
    save((secure) => userBubbleCookie(next, secure));
  }
  return (
    <ThemeContext.Provider
      value={{ theme, setTheme, userBubble, setUserBubble }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

function save(cookie: (secure: boolean) => string) {
  try {
    document.cookie = cookie(window.location.protocol === "https:");
  } catch {
    // The choice still applies for this visit.
  }
}
