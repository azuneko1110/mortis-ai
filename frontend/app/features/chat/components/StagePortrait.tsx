import { useTranslation } from "react-i18next";
import { displaySize } from "../../characters/components/characterDisplay";
import { CharacterPicture } from "../../characters/components/CharacterPicture";
import type { AvatarPreset } from "../../characters/types/character";
import type { StateView } from "../../character-state/model";
import { hasMoodToShow } from "../../character-state/mood";

/** The visual novel stage: the character's full portrait beside the story. */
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
  const mood = hasMoodToShow(state)
    ? t("characterState.moodSummary", {
        mood: t(`characterState.moods.${state!.emotion.mood}`),
        stage: t(`characterState.stages.${state!.relationship.stage}`),
      })
    : null;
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
      <div className="stage-portrait-caption">
        <p className="stage-portrait-name" style={displaySize(name)}>
          {name}
        </p>
        {mood && (
          <p className="stage-portrait-mood">
            <span
              aria-hidden="true"
              className="mood-chip-dot size-2.5 shrink-0 rounded-round"
            />
            {mood}
          </p>
        )}
      </div>
    </aside>
  );
}

/** Speaker label shown above a character's reply in the visual novel style. */
export function StageNameplate({ name }: { name?: string }) {
  return name ? (
    <p aria-hidden="true" className="stage-nameplate">
      {name}
    </p>
  ) : null;
}
