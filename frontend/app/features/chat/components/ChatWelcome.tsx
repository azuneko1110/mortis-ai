import { useTranslation } from "react-i18next";
import { CharacterAvatar } from "~/features/characters/components/CharacterAvatar";
import type { Character } from "~/features/characters/types/character";
import type { PortraitAvatar } from "~/features/portraits/model";

/** Introduces the character in a new chat and offers first messages. */
export function ChatWelcome({
  character,
  portrait,
  disabled,
  onSend,
}: {
  character: Pick<Character, "name" | "avatar" | "description">;
  portrait: PortraitAvatar;
  disabled: boolean;
  onSend: (content: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="m-auto flex w-full max-w-md flex-col items-center px-6 py-6 text-center">
      <CharacterAvatar
        size="card"
        avatar={character.avatar}
        portrait={portrait}
      />
      <p className="mt-3 max-w-full text-lg font-semibold [overflow-wrap:anywhere]">
        {character.name}
      </p>
      {character.description && (
        <p className="mt-1 line-clamp-3 text-sm leading-6 text-muted [overflow-wrap:anywhere]">
          {character.description}
        </p>
      )}
      <ul
        aria-label={t("chat.starters.label")}
        className="mt-5 flex flex-col items-center gap-2"
      >
        {(["greeting", "introduction", "story"] as const).map((starter) => (
          <li key={starter}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSend(t(`chat.starters.${starter}`))}
              className="min-h-11 rounded-composer border border-input-line px-4 py-2 text-sm text-ink enabled:hover:bg-hover disabled:opacity-60"
            >
              {t(`chat.starters.${starter}`)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
