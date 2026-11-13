import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { useCharacters } from "~/features/characters/CharacterProvider";
import { CharacterAvatar } from "~/features/characters/components/CharacterAvatar";
import { CharacterPage } from "~/features/characters/components/CharacterPage";
import { StartCharacterChat } from "~/features/characters/components/StartCharacterChat";

export default function Characters() {
  const { t } = useTranslation();
  const manager = useCharacters();
  return (
    <CharacterPage title={t("characters.library")}>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <p className="max-w-xl text-sm leading-6 text-muted">
          {t("characters.libraryDescription")}
        </p>
        <Link to="/characters/new" className="primary-button px-4 py-2 text-sm">
          {t("characters.create")}
        </Link>
      </div>
      {!manager.isReady ? (
        <p role="status">{t("characters.loading")}</p>
      ) : manager.characters.length === 0 ? (
        <div className="rounded-panel border border-line bg-surface-raised p-8 text-center">
          <h2 className="font-medium">{t("characters.empty")}</h2>
          <p className="mt-2 text-sm text-muted">
            {t("characters.emptyDescription")}
          </p>
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {manager.characters.map((character) => (
            <li
              key={character.id}
              className="flex min-w-0 flex-col rounded-panel border border-line bg-surface-raised p-5 shadow-soft"
            >
              <CharacterAvatar avatar={character.avatar} large />
              <h2 className="mt-4 break-words text-lg font-semibold">
                <Link
                  className="rounded-sm text-ink underline-offset-4 hover:underline"
                  to={`/characters/${encodeURIComponent(character.id)}`}
                >
                  {character.name}
                </Link>
              </h2>
              <p className="mt-2 flex-1 whitespace-pre-wrap break-words text-sm leading-6 text-muted">
                {character.description || t("characters.noDescription")}
              </p>
              <div className="mt-5">
                <StartCharacterChat character={character} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </CharacterPage>
  );
}
