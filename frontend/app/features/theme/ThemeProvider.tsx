import { createContext, useContext, useState, type ReactNode } from "react";
import { defaultTheme, themeCookie, type Theme } from "./theme";

const ThemeContext = createContext<{
  theme: Theme;
  setTheme: (theme: Theme) => void;
}>({ theme: defaultTheme, setTheme: () => {} });

export function useTheme() {
  return useContext(ThemeContext);
}

/** The saved theme is read from a cookie on the server, so the first paint has it. */
export function ThemeProvider({
  initial,
  children,
}: {
  initial: Theme;
  children: ReactNode;
}) {
  const [theme, setThemeState] = useState(initial);
  function setTheme(next: Theme) {
    setThemeState(next);
    try {
      document.cookie = themeCookie(
        next,
        window.location.protocol === "https:",
      );
    } catch {
      // The choice still applies for this visit.
    }
  }
  return (
    <ThemeContext.Provider value={{ theme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}
