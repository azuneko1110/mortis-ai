import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Switch } from "~/components/common/Switch";
import type { StateMode, StateView } from "./model";
export function BasicProgressionSettings({
  enabled,
  mode,
  saved,
  onChange,
}: {
  enabled: boolean;
  mode: StateMode;
  saved: StateView["settings"];
  onChange: (enabled: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const status = !saved.basicProgressionEnabled
    ? "disabled"
    : saved.basicProgressionEffective
      ? "enabled"
      : "paused";
  const unsaved =
    enabled !== saved.basicProgressionEnabled || mode !== saved.mode;
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="mt-5 border-t border-border-subtle pt-4"
    >
      <h3
        id={`${id}-title`}
        className="text-sm font-semibold text-text-primary"
      >
        {t("basicProgression.title")}
      </h3>
      <p
        id={`${id}-description`}
        className="mt-2 text-sm leading-6 text-text-secondary"
      >
        {t("basicProgression.description")}
      </p>
      <div className="mt-3">
        <Switch
          name="basicProgressionEnabled"
          value="true"
          checked={enabled}
          onChange={(event) => onChange(event.currentTarget.checked)}
          label={t("basicProgression.enable")}
          aria-describedby={`${id}-description ${id}-status ${id}-hint`}
        />
        {/* A checkbox omits its field when unchecked. The route requires exactly one true/false value. */}
        {!enabled && (
          <input type="hidden" name="basicProgressionEnabled" value="false" />
        )}
      </div>
      <p id={`${id}-status`} className="mt-1 text-sm text-text-secondary">
        {t("basicProgression.savedStatus", {
          status: t(`basicProgression.status.${status}`),
        })}
      </p>
      <p
        id={`${id}-hint`}
        className="mt-2 text-sm leading-6 text-text-secondary"
      >
        {t(
          enabled
            ? mode === "OFF"
              ? "basicProgression.offHint"
              : "basicProgression.freeHint"
            : "basicProgression.disabledHint",
        )}
      </p>
      {unsaved && (
        <p className="mt-2 text-sm text-text-secondary">
          {t("basicProgression.afterSave")}
        </p>
      )}
      <details className="mt-2 text-sm text-text-secondary">
        <summary className="min-h-11 cursor-pointer py-3 font-medium text-brand-outline-text">
          {t("basicProgression.details")}
        </summary>
        <p className="leading-6">{t("basicProgression.policy")}</p>
        <p className="mt-2 leading-6">{t("basicProgression.eligibility")}</p>
      </details>
    </section>
  );
}
