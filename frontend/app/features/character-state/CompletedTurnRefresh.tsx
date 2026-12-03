import { useProgressionRefresh } from "./useProgressionRefresh";

/** Reconciles the current character's state after completed chat turns. Renders nothing. */
export function CompletedTurnRefresh({ characterId }: { characterId: string }) {
  useProgressionRefresh(characterId);
  return null;
}
