import { useId } from "react";
import { useTranslation } from "react-i18next";
import { userBubbles } from "~/features/theme/theme";
import { useTheme } from "~/features/theme/ThemeProvider";

export function UserBubbleSwitcher() {
  const { t } = useTranslation(),
    { userBubble, setUserBubble } = useTheme();
  const id = useId();
  return (
    <div className="py-5">
      <p id={id} className="font-bold">
        {t("settings.userBubble")}
      </p>
      <p id={`${id}-hint`} className="mt-1 text-sm leading-6 text-muted">
        {t("settings.userBubbleDescription")}
      </p>
      <div
        role="radiogroup"
        aria-labelledby={id}
        aria-describedby={`${id}-hint`}
        className="mt-4 grid grid-cols-2 gap-3 min-[400px]:grid-cols-3 sm:grid-cols-6"
      >
        {userBubbles.map((option) => (
          <label key={option} data-bubble={option} className="theme-swatch">
            <input
              type="radio"
              name={id}
              value={option}
              checked={option === userBubble}
              onChange={() => setUserBubble(option)}
              className="choice-input"
            />
            {option === "AUTO"
              ? t("settings.userBubbleAuto")
              : t(`settings.themes.${option}`)}
          </label>
        ))}
      </div>
    </div>
  );
}
