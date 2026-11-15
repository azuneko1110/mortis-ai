import { createInstance } from "i18next";
import en from "./locales/en.json";
import zhCN from "./locales/zh-CN.json";

import { supportedLanguages, type UILanguage } from "./preferences";
export {
  supportedLanguages,
  isUILanguage,
  languageStorageKey,
  matchBrowserLanguage,
} from "./preferences";

export function createUII18n(language: UILanguage = "en") {
  const instance = createInstance();
  // Bundled resources initialize synchronously. Each provider owns its instance,
  // so one SSR request can never change the language of another request.
  void instance.init({
    resources: { en: { translation: en }, "zh-CN": { translation: zhCN } },
    lng: language,
    fallbackLng: "en",
    supportedLngs: [...supportedLanguages],
    initAsync: false,
    interpolation: { escapeValue: false },
    react: { useSuspense: false },
  });
  return instance;
}

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation";
    resources: { translation: typeof en };
  }
}
