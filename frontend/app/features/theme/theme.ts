export const themes = [
  "GRAY",
  "GREEN",
  "BLUE",
  "TERRACOTTA",
  "VIOLET",
] as const;
export type Theme = (typeof themes)[number];
export const defaultTheme: Theme = "GRAY";
const themeCookieName = "mortis-ai.theme";

export function isTheme(value: unknown): value is Theme {
  return themes.includes(value as Theme);
}

/** The saved theme colour, or gray when none is saved or the value is unknown. */
export function cookieTheme(cookie: string | null): Theme {
  const entry = cookie
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${themeCookieName}=`));
  const value = entry?.slice(themeCookieName.length + 1);
  return isTheme(value) ? value : defaultTheme;
}

export function themeCookie(theme: Theme, secure = false) {
  return `${themeCookieName}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? "; Secure" : ""}`;
}
