import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { useCharacters } from "~/features/characters/CharacterProvider";
import { CharacterPage } from "~/features/characters/components/CharacterPage";
import { CharacterForm } from "~/features/characters/components/CharacterForm";

export default function NewCharacter() {
  const { t } = useTranslation();
  const manager = useCharacters();
  const navigate = useNavigate();
  return (
    <CharacterPage title={t("characters.create")}>
      <ApiFeedback error={manager.error} />
      <CharacterForm
        disabled={!manager.isReady}
        cancelTo="/characters"
        onSave={async (input) => {
          const character = await manager.createCharacter(input);
          if (!character) return false;
          void navigate(`/characters/${encodeURIComponent(character.id)}`);
          return true;
        }}
      />
    </CharacterPage>
  );
}
