import { isId } from "../../lib/api/models.ts";
import type { StateView } from "./model";
export const completedCharacterTurn = "mortis:character-turn-completed";
export const confirmedCharacterState = "mortis:character-state-confirmed";
export const refreshDelays = [0, 1500, 2500] as const;
export interface CompletedTurn {
  characterId: string;
  requestId: string;
  scope: AbortSignal | undefined;
}
export interface ConfirmedState {
  state: StateView;
  scope: AbortSignal | undefined;
}
export function notifyCompletedTurn(detail: CompletedTurn) {
  if (
    typeof window !== "undefined" &&
    isId(detail.characterId) &&
    isId(detail.requestId) &&
    !detail.scope?.aborted
  )
    window.dispatchEvent(new CustomEvent(completedCharacterTurn, { detail }));
}
export function notifyConfirmedState(detail: ConfirmedState) {
  if (typeof window !== "undefined" && !detail.scope?.aborted)
    window.dispatchEvent(new CustomEvent(confirmedCharacterState, { detail }));
}
export function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const abort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}
/** Finite reconciliation only. No reward inference or generation/evaluation mutations. */
export async function refreshCompletedTurn({
  characterId,
  signal,
  read,
  publish,
  wait = pause,
}: {
  characterId: string;
  signal: AbortSignal;
  read: (signal: AbortSignal) => Promise<StateView>;
  publish: (state: StateView) => void;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}) {
  for (const delay of refreshDelays) {
    if (signal.aborted) return;
    if (delay) await wait(delay, signal);
    if (signal.aborted) return;
    const state = await read(signal);
    if (signal.aborted || state.characterId !== characterId) return;
    publish(state);
    if (
      !state.settings.basicProgressionEffective &&
      !state.settings.naturalEventInvitationsEnabled
    )
      return;
  }
}
