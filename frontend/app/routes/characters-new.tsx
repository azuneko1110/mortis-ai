export { pageLoader as loader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { useCharacters } from "~/features/characters/CharacterProvider";
import { useRef } from "react";
import { CharacterForm } from "~/features/characters/components/CharacterForm";

export default function NewCharacter() {
  const { t } = useTranslation();
  const manager = useCharacters();
  const navigate = useNavigate();
  const createdPath = useRef("");
  return (
    <CharacterForm
      title={t("characters.create")}
      appearance={
        <p className="text-sm text-muted">{t("portraits.afterCreate")}</p>
      }
      feedback={<ApiFeedback error={manager.error} />}
      onSaved={() => {
        void navigate(createdPath.current);
      }}
      disabled={!manager.isReady}
      cancelTo="/characters"
      onSave={async (input) => {
        const character = await manager.createCharacter(input);
        if (!character) return false;
        createdPath.current = `/characters/${encodeURIComponent(character.id)}`;
        return true;
      }}
    />
  );
}
