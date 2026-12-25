import { useTranslation } from "react-i18next";
import { BasicProgressionSettings } from "../BasicProgressionSettings";
import { stages, type StateView } from "../model";
import { card, type Draft, type UpdateDraft } from "./draft";

/** Minimum scores for each promotion. */
const requirements = [
  { stage: "ACQUAINTANCE", familiarity: 10, trust: 5 },
  { stage: "FAMILIAR", familiarity: 35, trust: 25 },
  { stage: "CLOSE", familiarity: 70, trust: 60 },
] as const;

export function RelationshipCard({
  id,
  disabled,
  draft,
  baseline,
  update,
}: {
  id: string;
  disabled: boolean;
  draft: Draft;
  baseline: StateView;
  update: UpdateDraft;
}) {
  const { t } = useTranslation();
  return (
    <fieldset disabled={disabled} className={`${card} min-w-0`}>
      <legend className="sr-only">{t("characterState.relationship")}</legend>
      <h2 className="mb-5 text-xl font-bold text-text-primary">
        {t("characterState.relationship")}
      </h2>
      <p id={`${id}-stage`} className="mb-3 text-sm font-medium">
        {t("characterState.stage")}
      </p>
      <div
        role="radiogroup"
        aria-labelledby={`${id}-stage`}
        aria-describedby={`${id}-stage-help ${id}-manual-stage-help`}
        className="grid grid-cols-4 gap-2"
      >
        {stages.map((stage, index) => (
          <label
            key={stage}
            data-reached={index <= stages.indexOf(draft.stage)}
            className="stage-step"
          >
            <input
              type="radio"
              name="stage"
              value={stage}
              checked={draft.stage === stage}
              onChange={() => update("stage", stage)}
              className="choice-input"
            />
            {t(`characterState.stages.${stage}`)}
          </label>
        ))}
      </div>
      <p
        id={`${id}-manual-stage-help`}
        className="mt-2 text-sm leading-6 text-text-secondary"
      >
        {t("characterState.manualStageHelp")}
      </p>
      <div className="my-6 grid gap-x-10 gap-y-5 sm:grid-cols-2">
        {(["familiarity", "trust"] as const).map((field) => (
          <div key={field}>
            <div className="flex items-center justify-between gap-4">
              <label className="text-sm font-medium" htmlFor={`${id}-${field}`}>
                {t(`characterState.${field}`)}
              </label>
              <input
                id={`${id}-${field}`}
                name={field}
                type="number"
                min={0}
                max={100}
                step={1}
                required
                value={draft[field]}
                onChange={(event) => update(field, event.target.value)}
                className="state-field h-action max-w-24"
              />
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={Number(draft[field]) || 0}
              onChange={(event) => update(field, event.target.value)}
              aria-label={t(`characterState.${field}Slider`)}
              className="score-range"
            />
            {/* The table below states the same requirements. */}
            <div
              aria-hidden="true"
              className="relative mx-2 h-5 text-xs text-text-secondary max-xl:hidden"
            >
              {requirements.map((requirement) => (
                <span
                  key={requirement.stage}
                  className="absolute -translate-x-1/2 whitespace-nowrap"
                  style={{ left: `${requirement[field]}%` }}
                >
                  {t(`characterState.stages.${requirement.stage}`)}{" "}
                  {requirement[field]}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="border-t border-border-subtle pt-4 text-sm text-text-secondary">
        <p id={`${id}-stage-help`} className="mb-3 leading-6">
          {t("characterState.stageRule")}
        </p>
        <table className="xl:sr-only w-full text-left text-xs leading-6 sm:text-sm">
          <caption className="sr-only">
            {t("characterState.promotionRequirements")}
          </caption>
          <thead>
            <tr>
              <th scope="col" className="font-medium">
                {t("characterState.stage")}
              </th>
              <th scope="col" className="font-medium">
                {t("characterState.familiarity")}
              </th>
              <th scope="col" className="font-medium">
                {t("characterState.trust")}
              </th>
            </tr>
          </thead>
          <tbody>
            {requirements.map(({ stage, familiarity, trust }) => (
              <tr key={stage}>
                <th scope="row" className="font-normal">
                  {t(`characterState.stages.${stage}`)}
                </th>
                <td>{familiarity}</td>
                <td>{trust}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <BasicProgressionSettings
        enabled={draft.basicProgressionEnabled}
        mode={draft.mode}
        saved={baseline.settings}
        onChange={(value) => update("basicProgressionEnabled", value)}
      />
    </fieldset>
  );
}
