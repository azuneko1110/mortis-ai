import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Sparkles } from "lucide-react";
import { Select } from "~/components/common/Select";
import { Switch } from "~/components/common/Switch";
import {
  dispositions,
  romanceStyles,
  type Disposition,
  type RomanceStyle,
  type StateView,
} from "../model";
import { card, type Draft, type UpdateDraft } from "./draft";

/** A vague, in-fiction reading of saved affection, so the number is not the only signal. */
function affectionHint(romance: StateView["romance"]) {
  if (romance.status === "DATING") return "dating";
  if (romance.status === "INTERESTED")
    return romance.affection >= 60 ? "smitten" : "interested";
  return romance.affection >= 15 ? "warm" : "none";
}

export function RomanceCard({
  id,
  disabled,
  draft,
  baseline,
  update,
  endRomanceForm,
  endDisabled,
}: {
  id: string;
  disabled: boolean;
  draft: Draft;
  baseline: StateView;
  update: UpdateDraft;
  endRomanceForm: string;
  endDisabled: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [confirmingEnd, setConfirmingEnd] = useState(false);
  const saved = baseline.romance;
  const unsaved =
    draft.romanceEnabled !== saved.enabled ||
    draft.romanceDisposition !== saved.disposition ||
    draft.romanceStyle !== saved.style ||
    draft.affection !== String(saved.affection);
  return (
    <fieldset disabled={disabled} className={`${card} min-w-0`}>
      <legend className="sr-only">{t("romance.title")}</legend>
      <h2 className="mb-3 flex items-center gap-3 text-lg font-bold text-text-primary">
        <Sparkles size={20} className="text-brand-soft" aria-hidden="true" />
        {t("romance.title")}
      </h2>
      <p
        id={`${id}-romance-description`}
        className="text-sm leading-6 text-text-secondary"
      >
        {t("romance.description")}
      </p>
      <div className="mt-3">
        <Switch
          name="romanceEnabled"
          value="true"
          checked={draft.romanceEnabled}
          onChange={(event) =>
            update("romanceEnabled", event.currentTarget.checked)
          }
          label={t("romance.enable")}
          aria-describedby={`${id}-romance-description`}
        />
        {/* A checkbox omits its field when unchecked. The route requires exactly one true/false value. */}
        {!draft.romanceEnabled && (
          <input type="hidden" name="romanceEnabled" value="false" />
        )}
      </div>
      <p className="mt-1 text-sm text-text-secondary">
        {t("romance.savedStatus", {
          status: saved.enabled
            ? t(`romance.hint.${affectionHint(saved)}`)
            : t("romance.off"),
        })}
      </p>
      {saved.confessionAvailableAt && (
        <p className="mt-1 text-sm text-text-secondary">
          {t("romance.cooldown", {
            time: new Date(saved.confessionAvailableAt).toLocaleString(
              i18n.language,
              { dateStyle: "medium", timeStyle: "short" },
            ),
          })}
        </p>
      )}
      {saved.status === "DATING" && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {confirmingEnd ? (
            <>
              <span className="text-sm text-text-secondary">
                {t("romance.endConfirm")}
              </span>
              <button
                type="submit"
                form={endRomanceForm}
                disabled={endDisabled}
                className="secondary-button destructive-outline-button min-h-11"
              >
                {t("romance.endConfirmAction")}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingEnd(false)}
                className="min-h-11 px-2 text-sm text-text-secondary hover:text-text-primary"
              >
                {t("romance.endCancel")}
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={endDisabled}
              onClick={() => setConfirmingEnd(true)}
              className="secondary-button min-h-11"
            >
              {t("romance.end")}
            </button>
          )}
          {endDisabled && !disabled && (
            <span className="text-sm text-text-secondary">
              {t("romance.endNeedsSave")}
            </span>
          )}
        </div>
      )}
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div>
          <label
            className="mb-2 block text-sm font-medium"
            htmlFor={`${id}-disposition`}
          >
            {t("romance.disposition")}
          </label>
          <Select
            id={`${id}-disposition`}
            name="romanceDisposition"
            className="w-full"
            value={draft.romanceDisposition}
            onChange={(event) =>
              update("romanceDisposition", event.target.value as Disposition)
            }
            aria-describedby={`${id}-disposition-help`}
          >
            {dispositions.map((value) => (
              <option key={value} value={value}>
                {t(`romance.dispositions.${value}`)}
              </option>
            ))}
          </Select>
          <p
            id={`${id}-disposition-help`}
            className="mt-2 text-sm leading-6 text-text-secondary"
          >
            {t(`romance.dispositionHelp.${draft.romanceDisposition}`)}
          </p>
        </div>
        <div>
          <label
            className="mb-2 block text-sm font-medium"
            htmlFor={`${id}-style`}
          >
            {t("romance.style")}
          </label>
          <Select
            id={`${id}-style`}
            name="romanceStyle"
            className="w-full"
            value={draft.romanceStyle}
            onChange={(event) =>
              update("romanceStyle", event.target.value as RomanceStyle)
            }
            aria-describedby={`${id}-style-help`}
          >
            {romanceStyles.map((value) => (
              <option key={value} value={value}>
                {t(`romance.styles.${value}`)}
              </option>
            ))}
          </Select>
          <p
            id={`${id}-style-help`}
            className="mt-2 text-sm leading-6 text-text-secondary"
          >
            {t(`romance.styleHelp.${draft.romanceStyle}`)}
          </p>
        </div>
        <div>
          <label
            className="mb-2 block text-sm font-medium"
            htmlFor={`${id}-affection`}
          >
            {t("romance.affection")}
          </label>
          <input
            id={`${id}-affection`}
            name="affection"
            type="number"
            min={0}
            max={100}
            step={1}
            required
            value={draft.affection}
            onChange={(event) => update("affection", event.target.value)}
            className="state-field h-action"
          />
        </div>
      </div>
      {unsaved && (
        <p className="mt-3 text-sm text-text-secondary">
          {t("romance.afterSave")}
        </p>
      )}
      {saved.status === "DATING" &&
        (!draft.romanceEnabled || draft.romanceDisposition === "NEVER") && (
          <p role="status" className="mt-2 text-sm font-medium">
            {t("romance.endsOnSave")}
          </p>
        )}
      <details className="mt-2 text-sm text-text-secondary">
        <summary className="min-h-11 cursor-pointer py-3 font-medium text-brand-outline-text">
          {t("romance.details")}
        </summary>
        <p className="leading-6">{t("romance.rules")}</p>
        <p className="mt-2 leading-6">{t("romance.confessionRules")}</p>
        <p className="mt-2 leading-6">{t("romance.expressionRules")}</p>
        <p className="mt-2 leading-6">{t("romance.boundaries")}</p>
      </details>
    </fieldset>
  );
}
