import { useEffect } from "react";
import { useProtectedSession } from "~/lib/auth/ProtectedSession";
import { resourceFetch } from "~/lib/auth/response.client";
import { stateView } from "./model";
import {
  completedCharacterTurn,
  notifyConfirmedState,
  refreshCompletedTurn,
  type CompletedTurn,
} from "./progressionRefresh";

/** Mounted once per current character conversation through `CompletedTurnRefresh` in the header. */
export function useProgressionRefresh(characterId: string) {
  const session = useProtectedSession();
  const scope = session?.signal;
  useEffect(() => {
    const completed = new Set<string>();
    let pending: AbortController | undefined;
    const listener = (event: Event) => {
      const turn = (event as CustomEvent<CompletedTurn>).detail;
      if (
        !turn ||
        turn.characterId !== characterId ||
        turn.scope !== scope ||
        scope?.aborted ||
        completed.has(turn.requestId)
      )
        return;
      completed.add(turn.requestId);
      if (completed.size > 64)
        completed.delete(completed.values().next().value!);
      pending?.abort();
      const current = new AbortController();
      pending = current;
      const signal = AbortSignal.any([
        current.signal,
        ...(scope ? [scope] : []),
      ]);
      void refreshCompletedTurn({
        characterId,
        signal,
        read: async (signal) => {
          const response = await resourceFetch(
            `/resources/character-state/${encodeURIComponent(characterId)}`,
            { signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]) },
          );
          if (!response.ok) throw new Error("State refresh unavailable");
          const value = await response.json();
          if (value.error) throw new Error("State refresh unavailable");
          return { ...stateView(value.state), pending: value.pending };
        },
        publish: (state) => notifyConfirmedState({ state, scope }),
      }).catch(() => {
        // Scoring delay/failure is not a chat failure. Opening the dashboard
        // still performs an authoritative read and offers normal retry.
      });
    };
    window.addEventListener(completedCharacterTurn, listener);
    return () => {
      window.removeEventListener(completedCharacterTurn, listener);
      pending?.abort();
    };
  }, [characterId, scope]);
}
