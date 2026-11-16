/** Copy representation/download headers, never hop-by-hop or cookie fields. */
export function binaryHeaders(response: Response, fallback: string) {
  const headers = new Headers({
    "Cache-Control": fallback,
    "X-Content-Type-Options": "nosniff",
  });
  for (const name of [
    "Content-Type",
    "Content-Length",
    "Content-Disposition",
    "Content-Language",
    "ETag",
    "Last-Modified",
    "Vary",
  ]) {
    const value = response.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const cache = response.headers.get("Cache-Control");
  if (cache && /\b(private|no-store)\b/i.test(cache))
    headers.set("Cache-Control", cache);
  return headers;
}
