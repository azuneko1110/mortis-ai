import { useEffect, useState } from "react";
import { useProtectedSession } from "~/lib/auth/ProtectedSession";
import { stateView, type StateView } from "./model";
import { newerState } from "./mood";
import {
  confirmedCharacterState,
  type ConfirmedState,
} from "./progressionRefresh";

/**
 * The chat's current character state: the page load's read, replaced by
 * newer confirmed reads published after completed turns.
 */
export function useCharacterMood(
  characterId: string | null | undefined,
  initial: StateView | null | undefined,
) {
  const scope = useProtectedSession()?.signal;
  const [live, setLive] = useState<StateView | null>(null);
  useEffect(() => {
    if (!characterId) return;
    const listener = (event: Event) => {
      const value = (event as CustomEvent<ConfirmedState>).detail;
      if (
        !value ||
        value.scope !== scope ||
        scope?.aborted ||
        value.state?.characterId !== characterId
      )
        return;
      try {
        setLive(stateView(value.state));
      } catch {
        // An invalid broadcast leaves the last valid state in place.
      }
    };
    window.addEventListener(confirmedCharacterState, listener);
    return () => window.removeEventListener(confirmedCharacterState, listener);
  }, [characterId, scope]);
  return newerState(initial, live, characterId);
}
