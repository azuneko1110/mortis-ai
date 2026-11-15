export const supportedLanguages = ["en", "zh-CN"] as const;
export type UILanguage = (typeof supportedLanguages)[number];
export const languagePreferences = [
  "AUTO",
  "ENGLISH",
  "SIMPLIFIED_CHINESE",
] as const;
export type LanguagePreference = (typeof languagePreferences)[number];
export const languageStorageKey = "mortis-ai.ui-language";
export const languageCookieName = languageStorageKey;
export function isUILanguage(value: unknown): value is UILanguage {
  return value === "en" || value === "zh-CN";
}
export function isLanguagePreference(
  value: unknown,
): value is LanguagePreference {
  return languagePreferences.includes(value as LanguagePreference);
}
export function savedPreference(
  value: unknown,
): LanguagePreference | undefined {
  if (isLanguagePreference(value)) return value;
  if (value === "en") return "ENGLISH";
  if (value === "zh-CN") return "SIMPLIFIED_CHINESE";
  return undefined;
}
export function matchBrowserLanguage(value: string): UILanguage | undefined {
  const base = value.trim().toLowerCase().replaceAll("_", "-").split("-")[0];
  return base === "en" ? "en" : base === "zh" ? "zh-CN" : undefined;
}
export function resolveLanguage(
  preference: LanguagePreference,
  languages: readonly string[] = [],
  fallback?: string,
): UILanguage {
  if (preference === "ENGLISH") return "en";
  if (preference === "SIMPLIFIED_CHINESE") return "zh-CN";
  return (
    [...languages, ...(fallback ? [fallback] : [])]
      .map(matchBrowserLanguage)
      .find(isUILanguage) ?? "en"
  );
}
export function cookiePreference(
  cookie: string | null,
): LanguagePreference | undefined {
  const entry = cookie
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${languageCookieName}=`));
  try {
    return savedPreference(
      entry
        ? decodeURIComponent(entry.slice(languageCookieName.length + 1))
        : undefined,
    );
  } catch {
    return undefined;
  }
}
export function preferenceCookie(
  preference: LanguagePreference,
  secure = false,
) {
  return `${languageCookieName}=${preference}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? "; Secure" : ""}`;
}
export function acceptedLanguages(header: string | null): string[] {
  return (header ?? "")
    .split(",")
    .map((entry, index) => {
      const [language, ...parameters] = entry.trim().split(";");
      const quality = parameters.find((p) => p.trim().startsWith("q="));
      const q = quality === undefined ? 1 : Number(quality.trim().slice(2));
      return { language, q, index };
    })
    .filter(
      (row) =>
        row.language && Number.isFinite(row.q) && row.q > 0 && row.q <= 1,
    )
    .sort((a, b) => b.q - a.q || a.index - b.index)
    .map((row) => row.language);
}
export function initialLanguage(
  cookie: string | null,
  acceptLanguage: string | null,
) {
  const saved = cookiePreference(cookie),
    preference = saved ?? "AUTO";
  return {
    preference,
    language: resolveLanguage(preference, acceptedLanguages(acceptLanguage)),
    hasPreference: saved !== undefined,
  };
}
export type InitialLanguage = ReturnType<typeof initialLanguage>;
