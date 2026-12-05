// The API returns UTC instants with variable fractional precision. Date.parse
// would discard the microseconds used by message cursors and conversation order.
export function instantKey(value: string) {
  const [seconds, fraction = ""] = value.slice(0, -1).split(".");
  return seconds + fraction.padEnd(9, "0");
}
