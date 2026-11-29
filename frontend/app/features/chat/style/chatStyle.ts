export const chatStyles = ["CLASSIC", "VISUAL_NOVEL"] as const;
export type ChatStyle = (typeof chatStyles)[number];
export const chatStyleCookieName = "mortis-ai.chat-style";

export function isChatStyle(value: unknown): value is ChatStyle {
  return chatStyles.includes(value as ChatStyle);
}

/** The saved chat style, or Classic when none is saved or the value is unknown. */
export function cookieChatStyle(cookie: string | null): ChatStyle {
  const entry = cookie
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${chatStyleCookieName}=`));
  const value = entry?.slice(chatStyleCookieName.length + 1);
  return isChatStyle(value) ? value : "CLASSIC";
}

export function chatStyleCookie(style: ChatStyle, secure = false) {
  return `${chatStyleCookieName}=${style}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? "; Secure" : ""}`;
}
