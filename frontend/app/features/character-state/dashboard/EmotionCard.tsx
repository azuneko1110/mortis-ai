import { useTranslation } from "react-i18next";
import { Clock3, SlidersHorizontal } from "lucide-react";
import { Select } from "~/components/common/Select";
import { moods, type Mood } from "../model";
import { card, type Draft, type UpdateDraft } from "./draft";

export function EmotionCard({
  id,
  disabled,
  draft,
  update,
  onMoodChange,
}: {
  id: string;
  disabled: boolean;
  draft: Draft;
  update: UpdateDraft;
  onMoodChange: (mood: Mood) => void;
}) {
  const { t } = useTranslation();
  const neutral = draft.mood === "NEUTRAL";
  return (
    <fieldset disabled={disabled} className={`${card} min-w-0`}>
      <legend className="sr-only">{t("characterState.emotion")}</legend>
      <h2 className="mb-5 flex items-center gap-3 text-lg font-semibold text-text-primary">
        <SlidersHorizontal
          size={20}
          className="text-brand-soft"
          aria-hidden="true"
        />
        {t("characterState.emotion")}
      </h2>
      <label className="mb-2 block text-sm font-medium" htmlFor={`${id}-mood`}>
        {t("characterState.mood")}
      </label>
      <Select
        id={`${id}-mood`}
        name="mood"
        className="w-full"
        value={draft.mood}
        onChange={(event) => onMoodChange(event.target.value as Mood)}
      >
        {moods.map((mood) => (
          <option key={mood} value={mood}>
            {t(`characterState.moods.${mood}`)}
          </option>
        ))}
      </Select>
      <div className="mb-2 mt-5 flex items-center justify-between gap-4">
        <label className="text-sm font-medium" htmlFor={`${id}-intensity`}>
          {t("characterState.intensity")}
        </label>
        <input
          id={`${id}-intensity`}
          name="intensity"
          type="number"
          min={neutral ? 0 : 1}
          max={neutral ? 0 : 100}
          step={1}
          required
          readOnly={neutral}
          value={draft.intensity}
          onChange={(event) => update("intensity", event.target.value)}
          aria-describedby={`${id}-intensity-help`}
          className="state-field h-action max-w-24"
        />
      </div>
      <input
        type="range"
        min={neutral ? 0 : 1}
        max={100}
        step={1}
        value={Number(draft.intensity) || (neutral ? 0 : 1)}
        disabled={neutral}
        onChange={(event) => update("intensity", event.target.value)}
        aria-label={t("characterState.intensitySlider")}
        aria-describedby={`${id}-intensity-help`}
        className="min-h-11 w-full cursor-pointer accent-brand-primary disabled:cursor-not-allowed disabled:opacity-50"
      />
      <div
        aria-hidden="true"
        className="flex justify-between text-xs text-text-secondary"
      >
        <span>{neutral ? 0 : 1}</span>
        <span>100</span>
      </div>
      <p
        id={`${id}-intensity-help`}
        className="mt-3 text-sm leading-6 text-text-secondary"
      >
        {t("characterState.intensityHelp")}
      </p>
      <p className="mt-3 flex items-start gap-2 text-sm leading-6 text-text-secondary">
        <Clock3 size={16} className="mt-1 shrink-0" aria-hidden="true" />
        {t("characterState.decayNote")}
      </p>
    </fieldset>
  );
}
