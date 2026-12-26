import { useId } from "react";
import { useTranslation } from "react-i18next";
import {
  bubbleColors,
  bubblePaint,
  type Speaker,
} from "~/features/theme/theme";
import { useTheme } from "~/features/theme/ThemeProvider";

export function BubbleSwitcher({ speaker }: { speaker: Speaker }) {
  const { t } = useTranslation(),
    { bubbles, setBubble } = useTheme();
  const id = useId();
  return (
    <div className="@container py-5">
      <p id={id} className="font-bold">
        {t(`settings.bubble.${speaker}`)}
      </p>
      <p id={`${id}-hint`} className="mt-1 text-sm leading-6 text-muted">
        {t(`settings.bubble.${speaker}Description`)}
      </p>
      <div
        role="radiogroup"
        aria-labelledby={id}
        aria-describedby={`${id}-hint`}
        className="bubble-options mt-4"
      >
        {bubbleColors.map((option) => {
          const { background, text } = bubblePaint(speaker, option);
          return (
            <label key={option} className="bubble-swatch">
              <input
                type="radio"
                name={id}
                value={option}
                checked={option === bubbles[speaker]}
                onChange={() => setBubble(speaker, option)}
                className="choice-input"
              />
              <span
                aria-hidden="true"
                style={{ background, color: text }}
                className={`rounded-control px-3 py-1 text-sm ${speaker === "user" ? "rounded-br-[3px]" : "rounded-tl-[3px]"}`}
              >
                {t("settings.bubble.sample")}
              </span>
              <span className="min-w-0 text-center">
                {t(`settings.bubble.colors.${option}`)}
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
