import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react";

export function ResetSection({
  id,
  disabled,
  token,
  buttonRef,
  onReset,
}: {
  id: string;
  disabled: boolean;
  token: string | null | undefined;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onReset: () => void;
}) {
  const { t } = useTranslation();
  return (
    <section
      aria-labelledby={`${id}-reset-title`}
      className="flex flex-wrap items-center justify-between gap-4 border-t border-border-subtle py-5"
    >
      <div className="min-w-0 flex-1 basis-64">
        <h2
          id={`${id}-reset-title`}
          className="text-base font-semibold text-text-primary"
        >
          {t("characterState.resetSection")}
        </h2>
        <p className="mt-2 text-sm leading-6 text-text-secondary">
          {t("characterState.resetHelp")}
        </p>
      </div>
      <button
        ref={buttonRef}
        type="button"
        className="secondary-button destructive-outline-button min-h-11 gap-2"
        disabled={disabled || !token}
        onClick={onReset}
      >
        <RotateCcw size={18} aria-hidden="true" />
        {t("characterState.reset")}
      </button>
    </section>
  );
}
