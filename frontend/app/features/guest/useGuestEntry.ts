import { useEffect, useRef, useState } from "react";
import {
  enterAsGuest,
  LoginFailure,
  type LoginCode,
} from "~/lib/auth/login.client";
import type { UiError } from "~/lib/api/types";

/**
 * Runs an action that needs an account, creating a guest first when there is none. The destination loads as a new
 * document, so the page starts with the new identity.
 */
export function useGuestEntry() {
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [entryError, setEntryError] = useState<LoginCode | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function enter(
    destination: (
      csrf: string,
      signal: AbortSignal,
    ) => Promise<{ to: string } | { error: UiError }>,
  ) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setEntryError(null);
    setError(null);
    let leaving = false;
    try {
      const csrf = await enterAsGuest(controller.signal);
      const result = await destination(csrf, controller.signal);
      if (controller.signal.aborted) return;
      if ("to" in result) {
        leaving = true;
        window.location.assign(result.to);
      } else setError(result.error);
    } catch (failure) {
      if (!controller.signal.aborted)
        setEntryError(
          failure instanceof LoginFailure
            ? failure.code
            : "backend_unavailable",
        );
    } finally {
      if (!leaving) {
        active.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }
  return { enter, busy, entryError, error };
}
