import { useId } from "react";
import { useTranslation } from "react-i18next";
import { themes } from "~/features/theme/theme";
import { useTheme } from "~/features/theme/ThemeProvider";

export function ThemeSwitcher() {
  const { t } = useTranslation(),
    { theme, setTheme } = useTheme();
  const id = useId();
  return (
    <div className="py-5">
      <p id={id} className="font-bold">
        {t("settings.theme")}
      </p>
      <p id={`${id}-hint`} className="mt-1 text-sm leading-6 text-muted">
        {t("settings.themeDescription")}
      </p>
      <div
        role="radiogroup"
        aria-labelledby={id}
        aria-describedby={`${id}-hint`}
        className="mt-4 grid grid-cols-2 gap-3 min-[400px]:grid-cols-3 sm:grid-cols-5"
      >
        {themes.map((option) => (
          <label key={option} data-swatch={option} className="theme-swatch">
            <input
              type="radio"
              name={id}
              value={option}
              checked={option === theme}
              onChange={() => setTheme(option)}
              className="choice-input"
            />
            {t(`settings.themes.${option}`)}
          </label>
        ))}
      </div>
    </div>
  );
}
