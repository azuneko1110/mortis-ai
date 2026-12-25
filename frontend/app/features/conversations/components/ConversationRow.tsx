import { MessageCircle } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useCharacters } from "~/features/characters/CharacterProvider";
import { CharacterAvatar } from "~/features/characters/components/CharacterAvatar";
import { defaultPortraitUrl } from "~/features/portraits/model";
import { useHydrated } from "~/lib/useHydrated";
import type { Conversation } from "../types/conversation";

/** The character's portrait, or a chat icon when the conversation has no character. */
export function ConversationAvatar({
  conversation: { characterId },
  size = "small",
}: {
  conversation: Conversation;
  size?: "small" | "medium";
}) {
  const { getCharacter } = useCharacters();
  if (!characterId)
    return (
      <span
        aria-hidden="true"
        className={`flex shrink-0 items-center justify-center rounded-control bg-tint text-on-tint ${size === "small" ? "size-8.5" : "size-11"}`}
      >
        <MessageCircle size={size === "small" ? 17 : 20} />
      </span>
    );
  return (
    <CharacterAvatar
      size={size}
      avatar={getCharacter(characterId)?.avatar ?? null}
      portrait={{ sources: [defaultPortraitUrl(characterId)], alt: "" }}
    />
  );
}

/** Portrait, title and last activity of a conversation on the chats page. */
export function ConversationRow({
  conversation,
}: {
  conversation: Conversation;
}) {
  const { i18n } = useTranslation();
  const hydrated = useHydrated();
  const { title, updatedAt } = conversation;
  const language = i18n.resolvedLanguage ?? "en";
  const time = useMemo(() => {
    const date = new Date(updatedAt);
    // The server knows neither the time zone nor when the page is read.
    const today = hydrated && date.toDateString() === new Date().toDateString();
    return new Intl.DateTimeFormat(language, {
      ...(today
        ? { hour: "2-digit", minute: "2-digit" }
        : { month: "short", day: "numeric" }),
      timeZone: hydrated ? undefined : "UTC",
    }).format(date);
  }, [language, hydrated, updatedAt]);
  return (
    <>
      <ConversationAvatar conversation={conversation} size="medium" />
      <span className="min-w-0 flex-1 truncate text-base font-medium text-ink">
        {title}
      </span>
      <time
        dateTime={updatedAt}
        aria-hidden="true"
        className="shrink-0 text-xs text-muted"
      >
        {time}
      </time>
    </>
  );
}
