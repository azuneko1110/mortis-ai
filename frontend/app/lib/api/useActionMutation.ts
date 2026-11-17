import { useProtectedSession } from "../auth/ProtectedSession";
import { useEffect, useRef, useState } from "react";
import { useRevalidator } from "react-router";
import type { ActionResult, Mutation, UiError } from "./types";
import { mutate } from "./mutation.client";
import { useCsrf } from "../auth/CsrfForm";

export function useActionMutation() {
  const { token, error: csrfError } = useCsrf();
  const revalidator = useRevalidator();
  const session = useProtectedSession();
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function submit<T>(input: Mutation): Promise<ActionResult<T>> {
    if (active.current) return { ok: false, error: { kind: "cancelled" } };
    if (!token) {
      const failure = csrfError ?? { kind: "csrfInvalid" as const };
      setError(failure);
      return { ok: false, error: failure };
    }
    const controller = new AbortController();
    const signal = session
      ? AbortSignal.any([controller.signal, session.signal])
      : controller.signal;
    active.current = controller;
    setBusy(true);
    setError(null);
    try {
      const result = await mutate<T>(input, signal, token);
      if (!signal.aborted) {
        if (result.ok) void revalidator.revalidate();
        else setError(result.error);
      }
      return signal.aborted
        ? { ok: false, error: { kind: "cancelled" } }
        : result;
    } finally {
      active.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }
  return { submit, error: error ?? csrfError, busy: busy || !token };
}
