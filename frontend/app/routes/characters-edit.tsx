import { PortraitEditor } from "~/features/portraits/PortraitEditor";
import { ApiFeedback } from "~/components/common/ApiFeedback";
export { loader, headers } from "./characters-detail";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import type { Route } from "./+types/characters-edit";
import { useCharacters } from "~/features/characters/CharacterProvider";
import {
  CharacterPage,
  CharacterNotFound,
} from "~/features/characters/components/CharacterPage";
import { CharacterForm } from "~/features/characters/components/CharacterForm";

export default function EditCharacter({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const manager = useCharacters();
  const navigate = useNavigate();
  const { character, portraits, error } = loaderData;
  if (error?.kind === "notFound") return <CharacterNotFound />;
  if (!character)
    return (
      <CharacterPage title={t("characters.edit")}>
        <ApiFeedback error={error} retry />
      </CharacterPage>
    );
  const detailPath = `/characters/${encodeURIComponent(character.id)}`;
  return (
    <CharacterPage title={t("characters.edit")}>
      <ApiFeedback error={manager.error} />
      <CharacterForm
        key={character.id}
        initial={character}
        disabled={!manager.isReady}
        cancelTo={detailPath}
        onSave={async (input) => {
          if (!(await manager.updateCharacter(character.id, input)))
            return false;
          void navigate(detailPath);
          return true;
        }}
      />
      <PortraitEditor id={character.id} view={portraits} />
    </CharacterPage>
  );
}
