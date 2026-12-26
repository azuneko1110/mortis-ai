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

/** Bubble colors: AUTO takes the theme's, the others are a dark color with white
    text or its light partner with charcoal text. */
export const bubbleColors = [
  "AUTO",
  "GRAY",
  "LIGHT_GRAY",
  "GREEN",
  "LIGHT_GREEN",
  "BLUE",
  "LIGHT_BLUE",
  "TERRACOTTA",
  "LIGHT_TERRACOTTA",
  "VIOLET",
  "LIGHT_VIOLET",
  "PINK",
  "LIGHT_PINK",
] as const;
export type BubbleColor = (typeof bubbleColors)[number];
/** Whose bubbles a color is for. */
export type Speaker = "character" | "user";
export type Bubbles = Record<Speaker, BubbleColor>;
export const defaultBubbles: Bubbles = {
  character: "LIGHT_VIOLET",
  user: "LIGHT_GREEN",
};
const bubbleCookieNames: Record<Speaker, string> = {
  character: "mortis-ai.character-bubble",
  user: "mortis-ai.user-bubble",
};

/** The saved theme color, or the default when none is saved or the value is unknown. */
export function cookieTheme(cookie: string | null): Theme {
  return savedChoice(cookie, themeCookieName, themes, defaultTheme);
}

export function themeCookie(theme: Theme, secure = false) {
  return choiceCookie(themeCookieName, theme, secure);
}

/** The saved bubble colors, read the same way as the theme. */
export function cookieBubbles(cookie: string | null): Bubbles {
  const saved = (speaker: Speaker) =>
    savedChoice(
      cookie,
      bubbleCookieNames[speaker],
      bubbleColors,
      defaultBubbles[speaker],
    );
  return { character: saved("character"), user: saved("user") };
}

export function bubbleCookie(
  speaker: Speaker,
  color: BubbleColor,
  secure = false,
) {
  return choiceCookie(bubbleCookieNames[speaker], color, secure);
}

/** The CSS background and text of a bubble; the values are in app.css. */
export function bubblePaint(speaker: Speaker, color: BubbleColor) {
  if (color === "AUTO")
    return {
      background: `var(--theme-${speaker}-bubble)`,
      text: `var(--theme-${speaker}-dialogue)`,
    };
  return {
    background: `var(--bubble-${color})`,
    text: color.startsWith("LIGHT_")
      ? "var(--bubble-text-on-light)"
      : "var(--bubble-text-on-dark)",
  };
}

/** Custom properties for <html>. AUTO sets none, so the theme and mood apply. */
export function bubbleStyle(bubbles: Bubbles): Record<string, string> {
  const style: Record<string, string> = {};
  for (const speaker of ["character", "user"] as const) {
    if (bubbles[speaker] === "AUTO") continue;
    const { background, text } = bubblePaint(speaker, bubbles[speaker]);
    style[`--${speaker}-bubble-choice`] = background;
    style[`--${speaker}-dialogue-choice`] = text;
  }
  return style;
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
