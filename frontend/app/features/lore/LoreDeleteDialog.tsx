import type { FormEvent, RefObject } from "react";
import { useTranslation } from "react-i18next";
import { CsrfForm as Form } from "~/lib/auth/CsrfForm";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import type { UiError } from "~/lib/api/types";
import type { LoreEntry } from "./model";

/** Confirms deleting one entry. The caller opens it with showModal(). */
export function LoreDeleteDialog({
  dialogRef,
  busy,
  entry,
  error,
  onDismiss,
  onClose,
  onSubmit,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  busy: boolean;
  entry: LoreEntry | null;
  error: UiError | null | undefined;
  onDismiss: () => void;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const { t } = useTranslation();
  return (
    <dialog
      ref={dialogRef}
      onCancel={(event) => {
        if (busy) event.preventDefault();
        else onDismiss();
      }}
      onClose={onClose}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>(
          "button:not(:disabled)",
        );
        const first = buttons[0],
          last = buttons[buttons.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
      className="m-auto max-w-[calc(100%-2rem)] rounded-panel border border-line bg-surface-raised p-6 text-ink backdrop:bg-overlay/50"
      aria-labelledby="lore-delete-title"
    >
      <ApiFeedback error={error} retry />
      <h2 id="lore-delete-title" className="font-medium">
        {t("lore.confirmDelete")}
      </h2>
      <p className="my-3 [overflow-wrap:anywhere]">{entry?.name}</p>
      <div className="flex flex-wrap gap-3">
        <button
          autoFocus
          disabled={busy}
          className="secondary-button brand-outline-button min-h-11"
          onClick={() => {
            dialogRef.current?.close();
            onDismiss();
          }}
        >
          {t("characters.cancel")}
        </button>
        <Form method="post" preventScrollReset onSubmit={onSubmit}>
          <input type="hidden" name="intent" value="delete" />
          <input type="hidden" name="entryId" value={entry?.id ?? ""} />
          <input type="hidden" name="version" value={entry?.version ?? 0} />
          <button
            disabled={busy}
            className="secondary-button destructive-outline-button min-h-11"
          >
            {t("lore.confirm")}
          </button>
        </Form>
      </div>
    </dialog>
  );
}
