import { useEffect, useRef } from "react";
import { useFetcher } from "react-router";
import type { ActionResult, Mutation } from "./types";

export function useActionMutation() {
  const fetcher = useFetcher<ActionResult<unknown>>();
  const resolve = useRef<((value: ActionResult<unknown>) => void) | null>(null);
  const previous = useRef<unknown>(null);
  const started = useRef(false);

  useEffect(() => {
    if (fetcher.state !== "idle") {
      started.current = true;
      return;
    }
    if (
      !resolve.current ||
      (!started.current && fetcher.data === previous.current)
    )
      return;
    const result =
      fetcher.data !== previous.current && fetcher.data
        ? fetcher.data
        : { ok: false as const, error: { kind: "cancelled" as const } };

    resolve.current(result);
    resolve.current = null;
  }, [fetcher.state, fetcher.data]);
  useEffect(
    () => () => {
      resolve.current?.({ ok: false, error: { kind: "cancelled" } });
      resolve.current = null;
    },
    [],
  );
  function submit<T>(input: Mutation): Promise<ActionResult<T>> {
    if (resolve.current)
      return Promise.resolve({ ok: false, error: { kind: "cancelled" } });

    previous.current = fetcher.data;
    started.current = false;
    return new Promise((done) => {
      resolve.current = (result) => done(result as ActionResult<T>);
      void fetcher.submit(JSON.stringify(input), {
        method: "POST",
        action: "/resources/mutations",
        encType: "application/json",
      });
    });
  }
  return {
    submit,
    error:
      fetcher.state === "idle" && fetcher.data && !fetcher.data.ok
        ? fetcher.data.error
        : null,
    busy: fetcher.state !== "idle",
  };
}
