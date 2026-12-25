import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useCharacters } from "~/features/characters/CharacterProvider";
import { CharacterAvatar } from "~/features/characters/components/CharacterAvatar";
import { defaultPortraitUrl } from "~/features/portraits/model";
import { useHydrated } from "~/lib/useHydrated";
import type { Conversation } from "../types/conversation";

/** Portrait, title and last activity of a conversation on the chats page. */
export function ConversationRow({
  conversation,
}: {
  conversation: Conversation;
}) {
  const { i18n } = useTranslation();
  const { getCharacter } = useCharacters();
  const hydrated = useHydrated();
  const { characterId, title, updatedAt } = conversation;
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
      <CharacterAvatar
        size="medium"
        avatar={(characterId && getCharacter(characterId)?.avatar) || null}
        portrait={
          characterId
            ? { sources: [defaultPortraitUrl(characterId)], alt: "" }
            : undefined
        }
      />
      <span className="min-w-0 flex-1 truncate text-base text-ink">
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
