import { useEffect, useRef, useState } from "react";
import { useCsrf } from "~/lib/auth/CsrfForm";
import { useProtectedSession } from "~/lib/auth/ProtectedSession";
import { saveDefaultPortrait } from "~/features/portraits/defaultPortrait.client";
import type { UiError } from "~/lib/api/types";
import type {
  Character,
  CharacterInput,
} from "~/features/characters/types/character";
import type {
  DefaultPortraitEdit,
  Portrait,
  PortraitView,
} from "~/features/portraits/model";
import { useIsGuest } from "~/lib/auth/account";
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
  const { character, portraits, error } = loaderData;
  if (error?.kind === "notFound") return <CharacterNotFound />;
  if (!character)
    return (
      <CharacterPage title={t("characters.edit")}>
        <ApiFeedback error={error} retry />
      </CharacterPage>
    );
  return (
    <Editor key={character.id} character={character} portraits={portraits} />
  );
}

function Editor({
  character,
  portraits,
}: {
  character: Character;
  portraits: PortraitView | null;
}) {
  const { t } = useTranslation();
  const guest = useIsGuest();
  const manager = useCharacters();
  const navigate = useNavigate();
  const { token } = useCsrf();
  const session = useProtectedSession();
  const saving = useRef<AbortController | null>(null);
  useEffect(() => () => saving.current?.abort(), []);
  const [initial] = useState(character);
  const [savedFields, setSavedFields] = useState<{
    input: CharacterInput;
    updatedAt: string;
  } | null>(null);
  const [edit, setEdit] = useState<DefaultPortraitEdit>(null);
  const [confirmedPortrait, setConfirmedPortrait] = useState<Portrait | null>();
  const [portraitError, setPortraitError] = useState<UiError | null>(null);
  const detailPath = `/characters/${encodeURIComponent(character.id)}`;
  return (
    <CharacterForm
      title={t("characters.edit")}
      appearance={
        guest ? (
          <p className="text-sm text-muted">{t("guest.noPortraits")}</p>
        ) : (
          <PortraitEditor
            id={character.id}
            view={portraits}
            confirmedPortrait={confirmedPortrait}
            edit={edit}
            onChange={(next) => {
              setEdit(next);
              setPortraitError(null);
            }}
          />
        )
      }
      portraitDirty={edit !== null}
      feedback={
        <>
          <ApiFeedback error={manager.error} />
          {manager.error?.kind === "characterConflict" && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => window.location.reload()}
            >
              {t("characters.editor.reload")}
            </button>
          )}
          {portraitError && (
            <p role="alert" className="my-2 text-sm">
              {t(
                savedFields ? "portraits.partialSave" : "portraits.saveFailed",
              )}
            </p>
          )}
          <ApiFeedback error={portraitError} />
        </>
      }
      onSaved={() => {
        void navigate(detailPath);
      }}
      initial={savedFields?.input ?? initial}
      disabled={!manager.isReady}
      cancelTo={detailPath}
      onSave={async (input, fieldsDirty) => {
        if (!token || saving.current) return false;
        const controller = new AbortController();
        saving.current = controller;
        const signal = session
          ? AbortSignal.any([controller.signal, session.signal])
          : controller.signal;
        setPortraitError(null);
        try {
          if (fieldsDirty) {
            const saved = await manager.updateCharacter(
              character.id,
              input,
              savedFields?.updatedAt ?? initial.updatedAt,
            );
            if (!saved || signal.aborted) return false;
            setSavedFields({ input, updatedAt: saved.updatedAt });
          }
          if (!edit) return true;
          const result = await saveDefaultPortrait(
            character.id,
            edit,
            token,
            signal,
          );
          if (signal.aborted) return false;
          if (!result.ok) {
            setPortraitError(result.error);
            return false;
          }
          setConfirmedPortrait(result.value);
          setEdit(null);
          return true;
        } finally {
          saving.current = null;
        }
      }}
    />
  );
}
