import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { Route } from "./+types/characters-detail";
import { useCharacters } from "~/features/characters/CharacterProvider";
import {
  CharacterPage,
  CharacterNotFound,
} from "~/features/characters/components/CharacterPage";
import { CharacterAvatar } from "~/features/characters/components/CharacterAvatar";
import { StartCharacterChat } from "~/features/characters/components/StartCharacterChat";
import { DeleteCharacterDialog } from "~/features/characters/components/DeleteCharacterDialog";

export default function CharacterDetails({ params }: Route.ComponentProps) {
  const { t } = useTranslation();
  const manager = useCharacters();
  if (!manager.isReady)
    return (
      <CharacterPage title={t("characters.loading")}>
        <p role="status">{t("characters.loading")}</p>
      </CharacterPage>
    );
  const character = manager.getCharacter(params.characterId);
  if (!character) return <CharacterNotFound />;
  return (
    <CharacterPage title={character.name}>
      <Link
        to="/characters"
        className="text-sm text-focus underline underline-offset-4"
      >
        {t("characters.backToLibrary")}
      </Link>
      <div className="mt-6 max-w-3xl rounded-panel border border-line bg-surface-raised p-5 shadow-soft sm:p-6">
        <CharacterAvatar avatar={character.avatar} large />
        <p className="mt-4 text-sm leading-6 text-muted">
          {t("characters.demoNotice")}
        </p>
        <dl className="mt-6 space-y-6">
          {(["description", "personality", "systemPrompt"] as const).map(
            (field) => (
              <div key={field}>
                <dt className="text-sm font-medium">
                  {t(`characters.${field}`)}
                </dt>
                <dd className="mt-2 whitespace-pre-wrap text-sm leading-6 text-muted [overflow-wrap:anywhere]">
                  {character[field] || t("characters.notSet")}
                </dd>
              </div>
            ),
          )}
        </dl>
        <div className="mt-8 flex flex-wrap gap-3">
          <StartCharacterChat character={character} />
          <Link
            to={`/characters/${encodeURIComponent(character.id)}/edit`}
            className="secondary-button"
          >
            {t("characters.edit")}
          </Link>
          <DeleteCharacterDialog character={character} />
        </div>
      </div>
    </CharacterPage>
  );
}
