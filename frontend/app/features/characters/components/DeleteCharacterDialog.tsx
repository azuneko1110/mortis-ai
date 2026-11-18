import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useId, useRef } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import type { Character } from "../types/character";
import { useCharacters } from "../CharacterProvider";
import { Trash2 } from "lucide-react";

export function DeleteCharacterDialog({ character }: { character: Character }) {
  const { t } = useTranslation();
  const manager = useCharacters();
  const navigate = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const heading = useId();
  const description = useId();
  const deleting = useRef(false);
  return (
    <>
      <button
        type="button"
        className="character-delete-action sidebar-action mt-1"
        onClick={() => {
          dialog.current?.showModal();
          cancel.current?.focus();
        }}
      >
        <Trash2 size={18} aria-hidden="true" />
        {t("characters.delete")}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={heading}
        aria-describedby={description}
        className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-panel border border-line bg-surface-raised p-6 text-ink shadow-soft backdrop:bg-overlay/50"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key !== "Tab") return;
          const buttons =
            event.currentTarget.querySelectorAll<HTMLButtonElement>(
              "button:not(:disabled)",
            );
          const first = buttons[0];
          const last = buttons[buttons.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
      >
        <h2 id={heading} className="text-lg font-semibold">
          {t("characters.deleteTitle")}
        </h2>
        <p
          id={description}
          className="mt-3 text-sm leading-6 text-muted [overflow-wrap:anywhere]"
        >
          {t("characters.deleteDescription", { name: character.name })}
        </p>
        <ApiFeedback error={manager.error} />
        <div className="mt-6 flex justify-end gap-3">
          <button
            disabled={manager.busy}
            ref={cancel}
            type="button"
            className="secondary-button"
            onClick={() => dialog.current?.close()}
          >
            {t("characters.cancel")}
          </button>
          <button
            type="button"
            disabled={manager.busy}
            className="character-delete-action secondary-button min-h-11 font-semibold"
            onClick={async () => {
              if (deleting.current) return;
              deleting.current = true;
              if (await manager.deleteCharacter(character.id)) {
                dialog.current?.close();
                void navigate("/characters");
              } else deleting.current = false;
            }}
          >
            {t("characters.delete")}
          </button>
        </div>
      </dialog>
    </>
  );
}
