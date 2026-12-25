import { useTranslation } from "react-i18next";
import { Sparkles } from "lucide-react";
import { Select } from "~/components/common/Select";
import { useIsGuest } from "~/lib/auth/account";
import { stateModes, type Evaluation, type StateMode } from "../model";
import { card, type Draft, type UpdateDraft } from "./draft";

export function EvaluationCard({
  id,
  disabled,
  draft,
  update,
  evaluateForm,
  evaluationDisabled,
  evaluationNeedsSave,
  jobs,
}: {
  id: string;
  disabled: boolean;
  draft: Draft;
  update: UpdateDraft;
  evaluateForm: string;
  evaluationDisabled: boolean;
  evaluationNeedsSave: boolean;
  jobs: Evaluation[];
}) {
  const { t } = useTranslation();
  const guest = useIsGuest();
  const modes = stateModes.filter((mode) => !guest || mode !== "LLM_ASSISTED");
  return (
    <fieldset disabled={disabled} className={`${card} min-w-0`}>
      <legend className="sr-only">{t("characterState.evaluation")}</legend>
      <h2 className="mb-5 flex items-center gap-3 text-lg font-semibold text-text-primary">
        <Sparkles size={20} className="text-brand-soft" aria-hidden="true" />
        {t("characterState.evaluation")}
      </h2>
      <label className="mb-2 block text-sm font-medium" htmlFor={`${id}-mode`}>
        {t("characterState.mode")}
      </label>
      <Select
        id={`${id}-mode`}
        name="mode"
        className="w-full"
        value={draft.mode}
        onChange={(event) => update("mode", event.target.value as StateMode)}
      >
        <>
          {modes.map((mode) => (
            <option key={mode} value={mode}>
              {t(`characterState.modes.${mode}`)}
            </option>
          ))}
        </>
      </Select>
      {!guest && (
        <>
          <p className="mt-4 text-sm leading-6 text-text-secondary">
            {t("characterState.costSummary")}
          </p>
          <details className="my-4 text-sm text-text-secondary">
            <summary className="min-h-11 cursor-pointer py-3 font-medium text-brand-outline-text">
              {t("characterState.evaluationDetails")}
            </summary>
            <p className="pb-3 leading-6">{t("characterState.costHelp")}</p>
          </details>
          <button
            form={evaluateForm}
            type="submit"
            className="secondary-button brand-outline-button min-h-11 gap-2"
            disabled={evaluationDisabled}
          >
            <Sparkles size={18} aria-hidden="true" />
            {t("characterState.evaluate")}
          </button>
          {evaluationNeedsSave && (
            <p className="mt-3 text-sm leading-6 text-text-secondary">
              {t("characterState.saveBeforeEvaluation")}
            </p>
          )}
        </>
      )}
      {jobs.map((job) => (
        <p
          key={job.id}
          role="status"
          className="mt-3 text-sm leading-6 text-text-secondary"
        >
          {t(`characterState.jobs.${job.status}`)}
        </p>
      ))}
    </fieldset>
  );
}
