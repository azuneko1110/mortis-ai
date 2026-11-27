/** Only local page destinations; auth/resources cannot become redirect loops. */
const unsafe = (value: string) =>
  [...value].some(
    (char) =>
      char === "\\" || char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127,
  );
export function safeReturnTo(value: string | null | undefined): string {
  if (!value?.startsWith("/") || value.startsWith("//") || unsafe(value))
    return "/characters";
  try {
    const origin = "https://mortis.invalid";
    const url = new URL(value, origin);
    let path = url.pathname;
    for (let i = 0; i < 4; i++) {
      const decoded = decodeURIComponent(path);
      if (decoded === path) break;
      path = decoded;
    }
    if (unsafe(path) || path.includes("%") || path.startsWith("//"))
      return "/characters";
    const normalized = new URL(path, origin);
    if (
      url.origin !== origin ||
      normalized.origin !== origin ||
      /^\/(login|auth|resources)(\/|$)/i.test(normalized.pathname)
    )
      return "/characters";
    if (url.pathname === "/" && !url.searchParams.get("conversation"))
      return "/characters";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/characters";
  }
}
