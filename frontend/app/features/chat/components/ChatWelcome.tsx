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
      <div className="chat-welcome-identity flex max-w-full flex-col items-center">
        <CharacterAvatar
          size="card"
          avatar={character.avatar}
          portrait={portrait}
        />
        <p className="mt-4 max-w-full text-2xl font-bold [overflow-wrap:anywhere]">
          {character.name}
        </p>
      </div>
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
              className="secondary-button bg-canvas"
            >
              {t(`chat.starters.${starter}`)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
