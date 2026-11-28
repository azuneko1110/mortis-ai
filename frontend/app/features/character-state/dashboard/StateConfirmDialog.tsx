import type { FormEvent, ReactNode, RefObject } from "react";
import { useTranslation } from "react-i18next";
import { CsrfForm as Form } from "~/lib/auth/CsrfForm";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import type { UiError } from "~/lib/api/types";

export function StateConfirmDialog({
  id,
  dialogRef,
  confirmation,
  dirty,
  busy,
  disabled,
  token,
  actionError,
  versions,
  guard,
  onClose,
  onConfirmRefresh,
}: {
  id: string;
  dialogRef: RefObject<HTMLDialogElement | null>;
  confirmation: "reset" | "refresh";
  dirty: boolean;
  busy: boolean;
  disabled: boolean;
  token: string | null | undefined;
  actionError: UiError | null;
  versions: ReactNode;
  guard: (event: FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
  onConfirmRefresh: () => void;
}) {
  const { t } = useTranslation();
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={`${id}-confirm-title`}
      aria-describedby={`${id}-confirm-description`}
      className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-panel border border-line bg-surface-raised p-6 text-ink shadow-soft backdrop:bg-overlay/50"
      onClose={onClose}
      onKeyDown={(event) => {
        event.stopPropagation();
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
    >
      <h2 id={`${id}-confirm-title`} className="text-lg font-semibold">
        {t(
          confirmation === "reset"
            ? "characterState.resetTitle"
            : "characterState.refreshTitle",
        )}
      </h2>
      <p
        id={`${id}-confirm-description`}
        className="my-4 text-sm leading-6 text-muted"
      >
        {t(
          confirmation === "reset"
            ? "characterState.resetHelp"
            : "characterState.refreshHelp",
        )}
      </p>
      {confirmation === "reset" && dirty && (
        <p className="mb-4 text-sm text-muted">
          {t("characterState.resetUnsaved")}
        </p>
      )}
      <ApiFeedback error={actionError} />
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className="secondary-button min-h-11"
          disabled={busy}
          onClick={() => dialogRef.current?.close()}
        >
          {t("characters.cancel")}
        </button>
        {confirmation === "reset" ? (
          <Form method="post" onSubmit={guard}>
            <input type="hidden" name="intent" value="reset" />
            {versions}
            <button
              type="submit"
              className="secondary-button destructive-outline-button min-h-11"
              disabled={disabled || !token}
            >
              {t("characterState.confirmReset")}
            </button>
          </Form>
        ) : (
          <button
            type="button"
            className="secondary-button min-h-11"
            disabled={disabled}
            onClick={onConfirmRefresh}
          >
            {t("characterState.confirmRefresh")}
          </button>
        )}
      </div>
    </dialog>
  );
}
