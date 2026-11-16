import { useEffect, useRef, useState } from "react";
import { useRevalidator } from "react-router";
import type { ActionResult, Mutation, UiError } from "./types";
import { mutate } from "./mutation.client";
import { useCsrf } from "../auth/CsrfForm";

export function useActionMutation() {
  const { token, error: csrfError } = useCsrf();
  const revalidator = useRevalidator();
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function submit<T>(input: Mutation): Promise<ActionResult<T>> {
    if (active.current) return { ok: false, error: { kind: "cancelled" } };
    if (!token)
      return { ok: false, error: csrfError ?? { kind: "csrfInvalid" } };
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError(null);
    try {
      const result = await mutate<T>(input, controller.signal, token);
      if (!controller.signal.aborted) {
        if (result.ok) void revalidator.revalidate();
        else setError(result.error);
      }
      return result;
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return { submit, error: error ?? csrfError, busy: busy || !token };
}
