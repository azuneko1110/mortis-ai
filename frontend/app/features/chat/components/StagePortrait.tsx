import { useId } from "react";
import { useTranslation } from "react-i18next";
import { CharacterPicture } from "../../characters/components/CharacterPicture";
import type { AvatarPreset } from "../../characters/types/character";
import type { StateView } from "../../character-state/model";

/** The visual novel stage beside the story: portrait, name, mood and closeness. */
export function StagePortrait({
  name,
  avatar,
  sources,
  state,
}: {
  name: string;
  avatar: AvatarPreset | null;
  sources: string[];
  state: StateView | null;
}) {
  const { t } = useTranslation();
  return (
    <aside aria-label={t("chat.stage")} className="stage-portrait">
      <div className="stage-portrait-frame">
        <CharacterPicture
          avatar={avatar}
          priority="high"
          portrait={{ sources, alt: t("portraits.avatarAlt", { name }) }}
          className="stage-portrait-image"
        />
      </div>
      <p className="mt-4 text-xl font-bold leading-snug [overflow-wrap:anywhere]">
        {name}
      </p>
      {state && <StageStatus state={state} />}
    </aside>
  );
}

function StageStatus({ state }: { state: StateView }) {
  const { t } = useTranslation();
  const id = useId();
  const { emotion, relationship, romance } = state;
  // Affection only grows with romance on; without it, familiarity is the measure.
  const [label, score] = romance.enabled
    ? [t("romance.affection"), romance.affection]
    : [t("characterState.familiarity"), relationship.familiarity];
  return (
    <div className="mt-3 space-y-2.5 text-sm">
      <dl className="space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted">{t("chat.stageMood")}</dt>
          <dd className="flex items-center gap-1.5 font-medium">
            <span
              aria-hidden="true"
              data-mood={emotion.mood}
              className="mood-dot size-2 shrink-0 rounded-round"
            />
            {t(`characterState.moods.${emotion.mood}`)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted">{t("characterState.relationship")}</dt>
          <dd className="font-medium">
            {t(`characterState.stages.${relationship.stage}`)}
          </dd>
        </div>
      </dl>
      <div>
        <div className="flex items-center justify-between gap-3">
          <span id={id} className="text-muted">
            {label}
          </span>
          <span aria-hidden="true" className="font-medium tabular-nums">
            {score}
          </span>
        </div>
        <div
          role="meter"
          aria-labelledby={id}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={score}
          className="mt-2 h-1.5 overflow-hidden rounded-round bg-active"
        >
          <div
            className="h-full rounded-round bg-chat-accent motion-safe:transition-[width]"
            style={{ width: `${score}%` }}
          />
        </div>
      </div>
    </div>
  );
}
