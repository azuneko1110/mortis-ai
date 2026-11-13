import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import type { Route } from "./+types/characters-edit";
import { useCharacters } from "~/features/characters/CharacterProvider";
import {
  CharacterPage,
  CharacterNotFound,
} from "~/features/characters/components/CharacterPage";
import { CharacterForm } from "~/features/characters/components/CharacterForm";

export default function EditCharacter({ params }: Route.ComponentProps) {
  const { t } = useTranslation();
  const manager = useCharacters();
  const navigate = useNavigate();
  if (!manager.isReady)
    return (
      <CharacterPage title={t("characters.loading")}>
        <p role="status">{t("characters.loading")}</p>
      </CharacterPage>
    );
  const character = manager.getCharacter(params.characterId);
  if (!character) return <CharacterNotFound />;
  const detailPath = `/characters/${encodeURIComponent(character.id)}`;
  return (
    <CharacterPage title={t("characters.edit")}>
      <CharacterForm
        key={character.id}
        initial={character}
        disabled={!manager.isReady}
        cancelTo={detailPath}
        onSave={(input) => {
          if (!manager.updateCharacter(character.id, input)) return false;
          void navigate(detailPath);
          return true;
        }}
      />
    </CharacterPage>
  );
}
