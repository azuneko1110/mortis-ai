import { useTranslation } from "react-i18next";
import { Select } from "~/components/common/Select";
import { promotionMinimums, stages } from "~/features/character-state/model";
import {
  defaultInitialRelationship,
  type InitialRelationship as Value,
} from "../types/character";

const scores = ["familiarity", "trust", "affection"] as const;

/** Where a new character's relationship starts. Existing characters use the relationship page instead. */
export function InitialRelationship({
  id,
  value = defaultInitialRelationship,
  disabled,
  invalid,
  onChange,
}: {
  id: string;
  value?: Value;
  disabled: boolean;
  invalid: boolean;
  onChange: (value: Value) => void;
}) {
  const { t } = useTranslation();
  const minimum = promotionMinimums[value.stage];
  const describedBy = `${id}-minimum${invalid ? ` ${id}-error` : ""}`;
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="space-y-3 border-t border-line pt-4"
    >
      <h2 id={`${id}-title`} className="text-sm font-bold">
        {t("characters.initialRelationship.title")}
      </h2>
      <p id={`${id}-hint`} className="text-xs leading-5 text-muted">
        {t("characters.initialRelationship.hint")}
      </p>
      <div>
        <label htmlFor={`${id}-stage`} className="text-sm font-medium">
          {t("characterState.stage")}
        </label>
        <Select
          id={`${id}-stage`}
          name="initialStage"
          value={value.stage}
          disabled={disabled}
          aria-describedby={`${id}-hint`}
          className="mt-1 w-full"
          onChange={(event) => {
            const stage =
              stages.find((item) => item === event.target.value) ?? "STRANGER";
            // Start from the stage's own minimums, so every choice is valid as is.
            onChange({ ...value, stage, ...promotionMinimums[stage] });
          }}
        >
          {stages.map((stage) => (
            <option key={stage} value={stage}>
              {t(`characterState.stages.${stage}`)}
            </option>
          ))}
        </Select>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {scores.map((field) => (
          <div key={field}>
            <label htmlFor={`${id}-${field}`} className="text-sm font-medium">
              {t(
                field === "affection"
                  ? "romance.affection"
                  : `characterState.${field}`,
              )}
            </label>
            <input
              id={`${id}-${field}`}
              name={field}
              type="number"
              min={field === "affection" ? 0 : minimum[field]}
              max={100}
              step={1}
              disabled={disabled}
              value={Number.isNaN(value[field]) ? "" : value[field]}
              aria-invalid={invalid}
              aria-describedby={
                field === "affection" ? `${id}-affection-hint` : describedBy
              }
              onChange={(event) =>
                onChange({ ...value, [field]: event.target.valueAsNumber })
              }
              className="editor-field mt-1 h-12"
            />
          </div>
        ))}
      </div>
      <p id={`${id}-minimum`} className="text-xs leading-5 text-muted">
        {t("characters.initialRelationship.minimum", {
          stage: t(`characterState.stages.${value.stage}`),
          ...minimum,
        })}
      </p>
      <p id={`${id}-affection-hint`} className="text-xs leading-5 text-muted">
        {t("characters.initialRelationship.affectionHint")}
      </p>
      {invalid && (
        <p id={`${id}-error`} role="alert" className="text-sm text-ink">
          {t("characters.validation.invalidRelationship")}
        </p>
      )}
    </section>
  );
}
