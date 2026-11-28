import { useTranslation } from "react-i18next";
import { Heart } from "lucide-react";
import { Select } from "~/components/common/Select";
import { BasicProgressionSettings } from "../BasicProgressionSettings";
import { NaturalInvitationSettings } from "../NaturalInvitationSettings";
import { stages, type Stage, type StateView } from "../model";
import { card, type Draft, type UpdateDraft } from "./draft";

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
      <h2 className="mb-5 flex items-center gap-3 text-lg font-semibold text-text-primary">
        <Heart size={20} className="text-brand-soft" aria-hidden="true" />
        {t("characterState.relationship")}
      </h2>
      <label className="mb-2 block text-sm font-medium" htmlFor={`${id}-stage`}>
        {t("characterState.stage")}
      </label>
      <Select
        id={`${id}-stage`}
        name="stage"
        className="w-full"
        value={draft.stage}
        onChange={(event) => update("stage", event.target.value as Stage)}
        aria-describedby={`${id}-stage-help ${id}-manual-stage-help`}
      >
        {stages.map((stage) => (
          <option key={stage} value={stage}>
            {t(`characterState.stages.${stage}`)}
          </option>
        ))}
      </Select>
      <p
        id={`${id}-manual-stage-help`}
        className="mt-2 text-sm leading-6 text-text-secondary"
      >
        {t("characterState.manualStageHelp")}
      </p>
      <div className="my-5 grid gap-4 sm:grid-cols-2">
        {(["familiarity", "trust"] as const).map((field) => (
          <div key={field}>
            <label
              className="mb-2 block text-sm font-medium"
              htmlFor={`${id}-${field}`}
            >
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
              className="state-field h-action"
            />
          </div>
        ))}
      </div>
      <div className="border-t border-border-subtle pt-4 text-sm text-text-secondary">
        <p id={`${id}-stage-help`} className="mb-3 leading-6">
          {t("characterState.stageRule")}
        </p>
        <table className="w-full text-left text-xs leading-6 sm:text-sm">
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
            {(
              [
                ["ACQUAINTANCE", 10, 5],
                ["FAMILIAR", 35, 25],
                ["CLOSE", 70, 60],
              ] as const
            ).map(([stage, familiarity, trust]) => (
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
      <NaturalInvitationSettings
        enabled={draft.naturalEventInvitationsEnabled}
        saved={baseline.settings.naturalEventInvitationsEnabled}
        onChange={(value) => update("naturalEventInvitationsEnabled", value)}
      />
    </fieldset>
  );
}
