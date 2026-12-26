import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { MoodChip } from "../../character-state/MoodChip";
import { defaultPortraitUrl, originalPortraitUrl } from "../../portraits/model";
import type { Character } from "../types/character";
import { displaySize } from "./characterDisplay";
import { CharacterPicture } from "./CharacterPicture";
import { StartCharacterChat } from "./StartCharacterChat";

/** The library's lead: the character of the most recent conversation. */
export function CharacterSpotlight({
  character,
}: {
  character: Pick<Character, "id" | "name" | "description" | "avatar">;
}) {
  const { t } = useTranslation();
  const { id, name, description, avatar } = character;
  return (
    <li className="character-spotlight">
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-4 p-4.5 md:px-10 md:py-8">
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          <h3
            style={displaySize(name)}
            className="min-w-0 text-[min(var(--display-size),2.75rem)] font-bold leading-[1.05] [overflow-wrap:anywhere] md:text-[min(var(--display-size),3.5rem)]"
          >
            <Link
              to={`/characters/${encodeURIComponent(id)}`}
              title={name}
              className="line-clamp-2 rounded-sm underline-offset-8 hover:underline"
            >
              {name}
            </Link>
          </h3>
          <MoodChip characterId={id} className="mb-1 bg-canvas text-ink" />
        </div>
        {description && (
          <p className="line-clamp-3 max-w-lg whitespace-pre-wrap text-base leading-7 [overflow-wrap:anywhere] max-md:hidden">
            {description}
          </p>
        )}
        <div className="md:max-w-sm">
          <StartCharacterChat character={character} className="min-h-12 px-4" />
        </div>
      </div>
      <div className="character-spotlight-cover">
        <CharacterPicture
          key={id}
          avatar={avatar}
          priority="high"
          portrait={{
            // Large enough to need the original; the thumbnail is the fallback.
            sources: [originalPortraitUrl(id), defaultPortraitUrl(id)],
            alt: t("portraits.avatarAlt", { name }),
          }}
        />
      </div>
    </li>
  );
}
