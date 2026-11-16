import type { HeadersArgs } from "react-router";

/** Preserve root language/cache headers and every separate session cookie. */
export function authHeaders({
  parentHeaders,
  loaderHeaders,
  actionHeaders,
  errorHeaders,
}: HeadersArgs) {
  const result = new Headers();
  const vary = new Set<string>();
  for (const source of [
    parentHeaders,
    loaderHeaders,
    actionHeaders,
    errorHeaders,
  ]) {
    if (!source) continue;
    source.forEach((value, key) => {
      if (key === "vary")
        for (const name of value.split(",")) vary.add(name.trim());
      else if (key !== "set-cookie") result.set(key, value);
    });
    for (const cookie of source.getSetCookie())
      result.append("Set-Cookie", cookie);
  }
  result.set("Cache-Control", "private, no-store");
  if (vary.size) result.set("Vary", [...vary].join(", "));
  return result;
}
