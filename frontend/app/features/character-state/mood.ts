import type { StateView } from "./model";

const revision = (state: StateView) =>
  state.emotion.version + state.relationship.version;

/** Prefers the newer of two reads of the same character's state. */
export function newerState(
  initial: StateView | null | undefined,
  live: StateView | null | undefined,
  characterId: string | null | undefined,
) {
  const current =
    initial && initial.characterId === characterId ? initial : null;
  if (!live || live.characterId !== characterId) return current;
  return !current || revision(live) >= revision(current) ? live : current;
}

/** Visible only once the character has a mood or has moved past strangers. */
export function hasMoodToShow(state: StateView | null) {
  return (
    !!state &&
    (state.emotion.mood !== "NEUTRAL" ||
      state.relationship.stage !== "STRANGER")
  );
}
