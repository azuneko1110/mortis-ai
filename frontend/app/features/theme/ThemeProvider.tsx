import { createContext, useContext, useState, type ReactNode } from "react";
import {
  bubbleCookie,
  defaultBubbles,
  defaultTheme,
  themeCookie,
  type BubbleColor,
  type Bubbles,
  type Speaker,
  type Theme,
} from "./theme";

const ThemeContext = createContext<{
  theme: Theme;
  setTheme: (theme: Theme) => void;
  bubbles: Bubbles;
  setBubble: (speaker: Speaker, color: BubbleColor) => void;
}>({
  theme: defaultTheme,
  setTheme: () => {},
  bubbles: defaultBubbles,
  setBubble: () => {},
});

export function useTheme() {
  return useContext(ThemeContext);
}

/** The saved colors are read from cookies on the server, so the first paint has them. */
export function ThemeProvider({
  initialTheme,
  initialBubbles,
  children,
}: {
  initialTheme: Theme;
  initialBubbles: Bubbles;
  children: ReactNode;
}) {
  const [theme, setThemeState] = useState(initialTheme);
  const [bubbles, setBubbles] = useState(initialBubbles);
  function setTheme(next: Theme) {
    setThemeState(next);
    save((secure) => themeCookie(next, secure));
  }
  function setBubble(speaker: Speaker, color: BubbleColor) {
    setBubbles((current) => ({ ...current, [speaker]: color }));
    save((secure) => bubbleCookie(speaker, color, secure));
  }
  return (
    <ThemeContext.Provider value={{ theme, setTheme, bubbles, setBubble }}>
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
