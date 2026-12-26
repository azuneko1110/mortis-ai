export const themes = [
  "GRAY",
  "GREEN",
  "BLUE",
  "TERRACOTTA",
  "VIOLET",
] as const;
export type Theme = (typeof themes)[number];
export const defaultTheme: Theme = "VIOLET";
const themeCookieName = "mortis-ai.theme";

/** Colors for the reader's own messages; AUTO takes the theme's. */
export const userBubbles = ["AUTO", ...themes] as const;
export type UserBubble = (typeof userBubbles)[number];
export const defaultUserBubble: UserBubble = "AUTO";
const userBubbleCookieName = "mortis-ai.user-bubble";

/** The saved theme color, or the default when none is saved or the value is unknown. */
export function cookieTheme(cookie: string | null): Theme {
  return savedChoice(cookie, themeCookieName, themes, defaultTheme);
}

export function themeCookie(theme: Theme, secure = false) {
  return choiceCookie(themeCookieName, theme, secure);
}

/** The saved color of the reader's bubbles, read the same way as the theme. */
export function cookieUserBubble(cookie: string | null): UserBubble {
  return savedChoice(
    cookie,
    userBubbleCookieName,
    userBubbles,
    defaultUserBubble,
  );
}

export function userBubbleCookie(userBubble: UserBubble, secure = false) {
  return choiceCookie(userBubbleCookieName, userBubble, secure);
}

function savedChoice<T extends string>(
  cookie: string | null,
  name: string,
  choices: readonly T[],
  fallback: T,
): T {
  const value = cookie
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
  return choices.find((choice) => choice === value) ?? fallback;
}

function choiceCookie(name: string, value: string, secure: boolean) {
  return `${name}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? "; Secure" : ""}`;
}
