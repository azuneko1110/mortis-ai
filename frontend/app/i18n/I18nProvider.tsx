import { useEffect, useState, type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import {
  createUII18n,
  isUILanguage,
  languageStorageKey,
  matchBrowserLanguage,
} from "./config";

export function I18nProvider({ children }: { children: ReactNode }) {
  const [instance] = useState(createUII18n);

  useEffect(() => {
    let preferred;
    try {
      const saved = window.localStorage.getItem(languageStorageKey);
      if (isUILanguage(saved)) preferred = saved;
    } catch {
      // Storage can be unavailable in private or restricted browser contexts.
    }
    preferred ??=
      navigator.languages.map(matchBrowserLanguage).find(isUILanguage) ?? "en";

    const persist = (language: string) => {
      if (!isUILanguage(language)) return;
      try {
        window.localStorage.setItem(languageStorageKey, language);
      } catch {
        // Switching still works for this visit when persistence is unavailable.
      }
    };
    instance.on("languageChanged", persist);
    // Browser APIs are read only after the initial English hydration completes.
    void instance.changeLanguage(preferred);
    return () => {
      instance.off("languageChanged", persist);
    };
  }, [instance]);

  return <I18nextProvider i18n={instance}>{children}</I18nextProvider>;
}
