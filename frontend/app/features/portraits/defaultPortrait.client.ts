import { resourceFetch } from "~/lib/auth/response.client";
import type { ActionResult } from "~/lib/api/types";
import { portrait, type DefaultPortraitEdit, type Portrait } from "./model";

export async function saveDefaultPortrait(
  characterId: string,
  edit: NonNullable<DefaultPortraitEdit>,
  token: string,
  signal: AbortSignal,
): Promise<ActionResult<Portrait | null>> {
  let body: FormData | URLSearchParams;
  if (edit === "remove") {
    body = new URLSearchParams({ intent: "delete" });
  } else {
    body = new FormData();
    body.set("file", edit);
  }
  try {
    const response = await resourceFetch(
      `/resources/portraits/${encodeURIComponent(characterId)}/DEFAULT`,
      {
        method: "POST",
        headers: { "X-CSRF-TOKEN": token },
        body,
        signal,
      },
    );
    const result = await response.json();
    if (!response.ok || result?.ok !== true)
      return { ok: false, error: result?.error ?? { kind: "unexpected" } };
    if (edit === "remove" && result.portrait === null)
      return { ok: true, value: null };
    const saved = portrait(result.portrait);
    if (
      edit === "remove" ||
      saved.characterId !== characterId ||
      saved.expression !== "DEFAULT"
    )
      return { ok: false, error: { kind: "unexpected" } };
    return { ok: true, value: saved };
  } catch {
    return {
      ok: false,
      error: { kind: signal.aborted ? "cancelled" : "network" },
    };
  }
}
