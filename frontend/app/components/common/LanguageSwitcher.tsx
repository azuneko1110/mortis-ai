import { Languages } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isUILanguage, supportedLanguages } from "~/i18n/config";

export function LanguageSwitcher() {
  const { t, i18n } = useTranslation();
  return (
    <label className="flex min-w-0 items-center gap-2 rounded-control border border-input-line bg-surface-raised motion-safe:transition-colors hover:border-input-line focus-within:border-focus focus-within:ring-2 focus-within:ring-focus/20 px-2.5 py-2 text-xs text-ink sm:px-3 sm:text-sm">
      <Languages size={16} aria-hidden="true" className="shrink-0 text-muted" />
      <span className="sr-only">{t("language.label")}</span>
      <select
        className="min-w-0 cursor-pointer rounded-sm bg-transparent"
        value={i18n.resolvedLanguage ?? "en"}
        onChange={(event) => {
          if (isUILanguage(event.target.value))
            void i18n.changeLanguage(event.target.value);
        }}
      >
        {supportedLanguages.map((language) => (
          <option key={language} value={language} lang={language}>
            {t(`language.${language}`)}
          </option>
        ))}
      </select>
    </label>
  );
}
