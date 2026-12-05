import type { StateView } from "../model";

export function draftOf(state: StateView) {
  return {
    familiarity: String(state.relationship.familiarity),
    trust: String(state.relationship.trust),
    stage: state.relationship.stage,
    mood: state.emotion.mood,
    intensity: String(state.emotion.intensity),
    mode: state.settings.mode,
    basicProgressionEnabled: state.settings.basicProgressionEnabled,
    romanceEnabled: state.romance.enabled,
    romanceDisposition: state.romance.disposition,
    romanceStyle: state.romance.style,
    affection: String(state.romance.affection),
  };
}
export type Draft = ReturnType<typeof draftOf>;
export type UpdateDraft = <K extends keyof Draft>(
  key: K,
  value: Draft[K],
) => void;
export const card =
  "rounded-card border border-border-subtle bg-card p-4 sm:p-6";
