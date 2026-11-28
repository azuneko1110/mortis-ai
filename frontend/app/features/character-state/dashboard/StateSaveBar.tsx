import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Check, LoaderCircle, RotateCcw, Save } from "lucide-react";
import type { UiError } from "~/lib/api/types";

export function StateSaveBar({
  busy,
  dirty,
  disabled,
  token,
  actionError,
  saveForm,
  refreshButtonRef,
  onRefresh,
}: {
  busy: boolean;
  dirty: boolean;
  disabled: boolean;
  token: string | null | undefined;
  actionError: UiError | null;
  saveForm: string;
  refreshButtonRef: RefObject<HTMLButtonElement | null>;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  return (
    <footer className="state-save-bar shrink-0 border-t border-border-subtle bg-card px-4 py-3 sm:px-8">
      <div className="mx-auto flex w-full max-w-[960px] flex-wrap items-center justify-between gap-3">
        <p
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 text-sm text-text-secondary"
        >
          {busy ? (
            <LoaderCircle
              size={16}
              className="shrink-0 motion-safe:animate-spin"
              aria-hidden="true"
            />
          ) : !dirty && !actionError ? (
            <Check
              size={16}
              className="shrink-0 text-brand-soft"
              aria-hidden="true"
            />
          ) : null}
          {t(
            busy
              ? "characterState.loading"
              : actionError
                ? "characterState.saveError"
                : dirty
                  ? "characterState.unsaved"
                  : "characterState.saved",
          )}
        </p>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <button
            ref={refreshButtonRef}
            type="button"
            aria-label={t("characterState.refresh")}
            className="secondary-button brand-outline-button min-h-11 flex-1 gap-2 sm:flex-none"
            disabled={disabled}
            onClick={onRefresh}
          >
            <RotateCcw size={18} className="shrink-0" aria-hidden="true" />
            <span className="sm:hidden" aria-hidden="true">
              {t("characterState.refreshShort")}
            </span>
            <span className="hidden sm:inline" aria-hidden="true">
              {t("characterState.refresh")}
            </span>
          </button>
          <button
            form={saveForm}
            type="submit"
            aria-label={t("characterState.save")}
            className="primary-button brand-button min-h-11 flex-1 px-4 py-2 text-sm sm:flex-none"
            disabled={disabled || !dirty || !token}
          >
            <span className="flex items-center justify-center gap-2">
              <Save size={18} className="shrink-0" aria-hidden="true" />
              <span className="sm:hidden" aria-hidden="true">
                {t("characters.save")}
              </span>
              <span className="hidden sm:inline" aria-hidden="true">
                {t("characterState.save")}
              </span>
            </span>
          </button>
        </div>
      </div>
    </footer>
  );
}
