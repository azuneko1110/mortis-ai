import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Flower2, Leaf, Moon, Sparkles } from "lucide-react";
import type { AvatarPreset } from "../../characters/types/character";
import type { StateView } from "../../character-state/model";
import { hasMoodToShow } from "../../character-state/mood";

const icons = { sparkles: Sparkles, moon: Moon, flower: Flower2, leaf: Leaf };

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
  const [failed, setFailed] = useState<string[]>([]);
  const source = sources.find((src) => !failed.includes(src));
  const fail = () =>
    setFailed((items) =>
      source && !items.includes(source) ? [...items, source] : items,
    );
  const Icon = icons[avatar ?? "sparkles"];
  const mood = hasMoodToShow(state)
    ? t("characterState.moodSummary", {
        mood: t(`characterState.moods.${state!.emotion.mood}`),
        stage: t(`characterState.stages.${state!.relationship.stage}`),
      })
    : null;
  return (
    <aside aria-label={t("chat.stage")} className="stage-portrait">
      <div className="stage-portrait-frame">
        {source ? (
          <img
            key={source}
            src={source}
            alt={t("portraits.avatarAlt", { name })}
            fetchPriority="high"
            ref={(image) => {
              if (image?.complete && image.naturalWidth === 0) fail();
            }}
            onError={fail}
            className="stage-portrait-image"
          />
        ) : (
          <Icon
            aria-hidden="true"
            size={56}
            strokeWidth={1.25}
            className="stage-portrait-icon"
          />
        )}
      </div>
      <div className="stage-portrait-caption">
        <p className="stage-portrait-name">{name}</p>
        {mood && <p className="stage-portrait-mood">{mood}</p>}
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
