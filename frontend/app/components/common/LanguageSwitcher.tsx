import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Segmented } from "./Segmented";
import { useLanguagePreference } from "~/i18n/I18nProvider";

export function LanguageSwitcher() {
  const { t } = useTranslation(),
    { preference, setPreference } = useLanguagePreference();
  const id = useId();
  return (
    <div className="flex flex-col gap-3 py-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p id={id} className="font-bold">
          {t("language.label")}
        </p>
        <p id={`${id}-hint`} className="mt-1 text-sm leading-6 text-muted">
          {t("settings.languageDescription")}
        </p>
      </div>
      <Segmented
        className="max-sm:flex"
        aria-labelledby={id}
        aria-describedby={`${id}-hint`}
        value={preference}
        onChange={setPreference}
        options={[
          { value: "AUTO", label: t("language.auto") },
          {
            value: "SIMPLIFIED_CHINESE",
            label: t("language.zh-CN"),
            lang: "zh-CN",
          },
          { value: "ENGLISH", label: t("language.en"), lang: "en" },
        ]}
      />
    </div>
  );
}
