import { Select } from "~/components/common/Select";
import { Languages } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isUILanguage, supportedLanguages } from "~/i18n/config";

export function LanguageSwitcher() {
  const { t, i18n } = useTranslation();
  return (
    <label className="flex min-w-0 items-center gap-2 text-sm text-ink">
      <Languages size={16} aria-hidden="true" className="shrink-0 text-muted" />
      <span className="sr-only">{t("language.label")}</span>
      <Select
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
      </Select>
    </label>
  );
}
