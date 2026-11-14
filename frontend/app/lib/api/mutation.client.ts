import type { ActionResult, Mutation } from "./types";
// Only the same-origin React Router resource action is reachable from the UI.
// Message lifecycles outlive the selected route and are bound to a stable ID.
export async function mutate<T>(
  input: Mutation,
  signal?: AbortSignal,
): Promise<ActionResult<T>> {
  try {
    const response = await fetch("/resources/mutations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal,
    });
    const result: unknown = await response.json();
    if (typeof result !== "object" || result === null || !("ok" in result))
      return { ok: false, error: { kind: "unexpected" } };
    return result as ActionResult<T>;
  } catch {
    return {
      ok: false,
      error: { kind: signal?.aborted ? "cancelled" : "network" },
    };
  }
}
