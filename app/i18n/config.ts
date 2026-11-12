import { createInstance } from "i18next";
import en from "./locales/en.json";
import zhCN from "./locales/zh-CN.json";

export const supportedLanguages = ["en", "zh-CN"] as const;
export type UILanguage = (typeof supportedLanguages)[number];
export const languageStorageKey = "mortis-ai.ui-language";

export function isUILanguage(value: unknown): value is UILanguage {
  return value === "en" || value === "zh-CN";
}

// Deliberately exclude Traditional Chinese rather than silently changing script.
export function matchBrowserLanguage(value: string): UILanguage | undefined {
  const language = value.toLowerCase();
  if (language === "en" || language.startsWith("en-")) return "en";
  if (
    language === "zh" ||
    language === "zh-cn" ||
    language === "zh-sg" ||
    language === "zh-hans" ||
    language.startsWith("zh-hans-")
  )
    return "zh-CN";
  return undefined;
}

export function createUII18n() {
  const instance = createInstance();
  // Bundled resources initialize synchronously. Each provider owns its instance,
  // so one SSR request can never change the language of another request.
  void instance.init({
    resources: { en: { translation: en }, "zh-CN": { translation: zhCN } },
    lng: "en",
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
