import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { I18nextProvider } from "react-i18next";
import { createUII18n } from "./config";
import {
  languageStorageKey,
  preferenceCookie,
  resolveLanguage,
  savedPreference,
  type InitialLanguage,
  type LanguagePreference,
} from "./preferences";
const PreferenceContext = createContext<{
  preference: LanguagePreference;
  setPreference: (preference: LanguagePreference) => void;
} | null>(null);
export function useLanguagePreference() {
  const context = useContext(PreferenceContext);
  if (!context) throw new Error("Missing language provider");
  return context;
}
// Invoked only after hydration or from a user event, never during SSR.
function persistPreference(next: LanguagePreference) {
  try {
    document.cookie = preferenceCookie(
      next,
      window.location.protocol === "https:",
    );
  } catch {
    /* In-memory switching remains usable. */
  }
  try {
    window.localStorage.removeItem(languageStorageKey);
  } catch {
    /* The cookie remains authoritative. */
  }
}
export function I18nProvider({
  children,
  initial,
}: {
  children: ReactNode;
  initial: InitialLanguage;
}) {
  const [startup] = useState(initial);
  const [instance] = useState(() => createUII18n(startup.language));
  const [preference, setPreferenceState] = useState(startup.preference);
  const current = useRef(startup.preference);
  const initialized = useRef(false);
  function apply(next: LanguagePreference) {
    current.current = next;
    setPreferenceState(next);
    void instance.changeLanguage(
      resolveLanguage(next, navigator.languages ?? [], navigator.language),
    );
    persistPreference(next);
  }
  useEffect(() => {
    const syncPreference = () => setPreferenceState(current.current);
    instance.on("languageChanged", syncPreference);
    let next = initialized.current ? current.current : startup.preference;
    // A cookie is authoritative. Read the old LocalStorage value only once, if no cookie exists.
    if (!initialized.current && !startup.hasPreference) {
      try {
        next =
          savedPreference(window.localStorage.getItem(languageStorageKey)) ??
          next;
      } catch {
        /* No readable legacy preference. */
      }
    }
    initialized.current = true;
    current.current = next;
    void instance.changeLanguage(
      resolveLanguage(next, navigator.languages ?? [], navigator.language),
    );
    persistPreference(next);
    const changed = () => {
      if (current.current === "AUTO")
        void instance.changeLanguage(
          resolveLanguage(
            "AUTO",
            navigator.languages ?? [],
            navigator.language,
          ),
        );
    };
    window.addEventListener("languagechange", changed);
    return () => {
      window.removeEventListener("languagechange", changed);
      instance.off("languageChanged", syncPreference);
    };
  }, [instance, startup]);
  return (
    <PreferenceContext value={{ preference, setPreference: apply }}>
      <I18nextProvider i18n={instance}>{children}</I18nextProvider>
    </PreferenceContext>
  );
}
