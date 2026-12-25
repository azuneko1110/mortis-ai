import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useProtectedSession } from "~/lib/auth/ProtectedSession";
import { resourceFetch } from "~/lib/auth/response.client";
import { stateView, type StateView } from "./model";

/** The character's mood and relationship stage. Shows nothing until they are known. */
export function MoodChip({
  characterId,
  className = "",
}: {
  characterId: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const session = useProtectedSession()?.signal;
  const [state, setState] = useState<StateView | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      ...(session ? [session] : []),
    ]);
    void (async () => {
      try {
        const response = await resourceFetch(
          `/resources/character-state/${encodeURIComponent(characterId)}`,
          { signal },
        );
        if (!response.ok) return;
        const value = await response.json();
        if (!value.error && !signal.aborted) setState(stateView(value.state));
      } catch {
        // The chip is decoration: without it the page is still complete.
      }
    })();
    return () => controller.abort();
  }, [characterId, session]);
  if (state?.characterId !== characterId) return null;
  return (
    <span className={`chip ${className}`}>
      <span
        aria-hidden="true"
        data-mood={state.emotion.mood}
        className="mood-dot size-2 shrink-0 rounded-round"
      />
      {t("characterState.moodSummary", {
        mood: t(`characterState.moods.${state.emotion.mood}`),
        stage: t(`characterState.stages.${state.relationship.stage}`),
      })}
    </span>
  );
}
