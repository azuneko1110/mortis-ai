import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useId, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import type { Character } from "../types/character";
import { useCharacters } from "../CharacterProvider";
import { resourceFetch } from "~/lib/auth/response.client";
import { useProtectedSession } from "~/lib/auth/ProtectedSession";
import { useConversations } from "../../conversations/ConversationProvider";
import type { Versions } from "../../character-state/model";
import type { UiError } from "~/lib/api/types";
import { RotateCcw, Trash2 } from "lucide-react";

export function CharacterDestructiveDialog({
  character,
  reset = false,
}: {
  character: Character;
  reset?: boolean;
}) {
  const { t } = useTranslation();
  const manager = useCharacters();
  const navigate = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const heading = useId();
  const description = useId();
  const deleting = useRef(false);
  const conversations = useConversations();
  const session = useProtectedSession();
  const [snapshot, setSnapshot] = useState<{
    versions: Versions;
    conversations: number;
    memories: number;
  } | null>(null);
  const preview = useRef<AbortController | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  const [success, setSuccess] = useState(false);
  const busy = reset ? conversations.busy : manager.busy;
  const label = t(reset ? "characters.completeReset" : "characters.delete");
  const Icon = reset ? RotateCcw : Trash2;
  async function open() {
    dialog.current?.showModal();
    cancel.current?.focus();
    if (!reset) return;
    setSnapshot(null);
    setError(null);
    setSuccess(false);
    const controller = new AbortController();
    preview.current = controller;
    const signal = session
      ? AbortSignal.any([controller.signal, session.signal])
      : controller.signal;
    try {
      const response = await resourceFetch(
        `/resources/character-reset/${character.id}`,
        { signal },
      );
      const data = await response.json();
      if (signal.aborted) return;
      if (response.ok && data.characterId === character.id) setSnapshot(data);
      else setError(data.error ?? { kind: "unexpected" });
    } catch {
      if (!signal.aborted) setError({ kind: "network" });
    }
  }
  return (
    <>
      <button
        type="button"
        className="character-delete-action sidebar-action mt-1"
        onClick={open}
      >
        <Icon size={18} aria-hidden="true" />
        {label}
      </button>
      {success && <p role="status">{t("characters.resetSuccess")}</p>}
      <dialog
        onCancel={(event) => {
          if (reset && deleting.current) event.preventDefault();
        }}
        onClose={() => preview.current?.abort()}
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
          {t(reset ? "characters.completeReset" : "characters.deleteTitle")}
        </h2>
        <p
          id={description}
          className="mt-3 text-sm leading-6 text-muted [overflow-wrap:anywhere]"
        >
          {t(
            reset
              ? "characters.completeResetHelp"
              : "characters.deleteDescription",
            { name: character.name },
          )}
        </p>
        {reset && snapshot && (
          <p className="mt-3 text-sm text-muted">
            {t("characters.resetCounts", snapshot)}
          </p>
        )}
        <ApiFeedback error={reset ? error : manager.error} />
        <div className="mt-6 flex justify-end gap-3">
          <button
            disabled={busy}
            ref={cancel}
            type="button"
            className="secondary-button"
            onClick={() => dialog.current?.close()}
          >
            {t("characters.cancel")}
          </button>
          <button
            type="button"
            disabled={busy || (reset && !snapshot)}
            className="character-delete-action secondary-button min-h-11 font-semibold"
            onClick={async () => {
              if (deleting.current) return;
              deleting.current = true;
              if (reset && snapshot) {
                const result = await conversations.resetCharacter(
                  character.id,
                  snapshot.versions,
                );
                deleting.current = false;
                if (result.ok) {
                  dialog.current?.close();
                  setSuccess(true);
                } else setError(result.error);
              } else if (
                !reset &&
                (await manager.deleteCharacter(character.id))
              ) {
                dialog.current?.close();
                void navigate("/characters");
              } else deleting.current = false;
            }}
          >
            {label}
          </button>
        </div>
      </dialog>
    </>
  );
}
