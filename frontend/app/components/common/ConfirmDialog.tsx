import { useId, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

/** A button that asks before acting. `onConfirm` resolves to true once done, which closes the dialog. */
export function ConfirmDialog({
  trigger,
  triggerClassName,
  title,
  confirm,
  danger = false,
  busy,
  onConfirm,
  children,
}: {
  trigger: ReactNode;
  triggerClassName: string;
  title: string;
  confirm: string;
  danger?: boolean;
  busy: boolean;
  onConfirm: () => Promise<boolean>;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const id = useId();
  return (
    <>
      <button
        type="button"
        className={triggerClassName}
        onClick={() => {
          dialog.current?.showModal();
          cancel.current?.focus();
        }}
      >
        {trigger}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
        className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-panel border border-line bg-surface-raised p-6 text-ink shadow-soft backdrop:bg-overlay/50"
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <h2 id={`${id}-title`} className="text-lg font-semibold">
          {title}
        </h2>
        <div
          id={`${id}-text`}
          className="mt-3 space-y-3 text-sm leading-6 text-muted [overflow-wrap:anywhere]"
        >
          {children}
        </div>
        <div className="mt-6 flex justify-end gap-3">
          <button
            ref={cancel}
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => dialog.current?.close()}
          >
            {t("characters.cancel")}
          </button>
          <button
            type="button"
            className={`${danger ? "character-delete-action " : ""}secondary-button min-h-11 font-semibold`}
            disabled={busy}
            onClick={async () => {
              if (await onConfirm()) dialog.current?.close();
            }}
          >
            {confirm}
          </button>
        </div>
      </dialog>
    </>
  );
}
