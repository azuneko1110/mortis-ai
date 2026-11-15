import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Select } from "./Select";
import { useLanguagePreference } from "~/i18n/I18nProvider";
import { isLanguagePreference } from "~/i18n/preferences";
export function LanguageSwitcher() {
  const { t } = useTranslation(),
    { preference, setPreference } = useLanguagePreference();
  const id = useId();
  return (
    <div className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium">
          {t("language.label")}
        </label>
        <p id={`${id}-hint`} className="mt-1 text-sm leading-6 text-muted">
          {t("settings.languageDescription")}
        </p>
      </div>
      <Select
        id={id}
        aria-describedby={`${id}-hint`}
        value={preference}
        onChange={(event) => {
          if (isLanguagePreference(event.target.value))
            setPreference(event.target.value);
        }}
        className="w-full shrink-0 sm:w-48"
      >
        <option value="AUTO">{t("language.auto")}</option>
        <option value="ENGLISH" lang="en">
          {t("language.en")}
        </option>
        <option value="SIMPLIFIED_CHINESE" lang="zh-CN">
          {t("language.zh-CN")}
        </option>
      </Select>
    </div>
  );
}
