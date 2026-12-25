import { useEffect, useMemo, useRef, useState } from "react";
import { resourceFetch } from "../auth/response.client";
import { useProtectedSession } from "../auth/ProtectedSession";
import type { NavigationPage } from "./navigation";
import type { UiError } from "./types";
import { instantKey } from "./instant";

export function useNavigationPage<
  T extends { id: string; createdAt: string; updatedAt?: string },
>(
  kind: "characters" | "conversations" | "public-characters",
  first: NavigationPage<T>,
  decode: (raw: unknown) => NavigationPage<T>,
) {
  const scope = useProtectedSession()?.signal;
  const pending = useRef<AbortController | null>(null);
  const [state, setState] = useState({
    base: first,
    items: first.items,
    cursor: first.nextCursor,
    busy: false,
    error: null as UiError | null,
  });
  // A revalidation replaces the snapshot, including its cursor. Never merge a late response into a new one.
  if (state.base !== first)
    setState({
      base: first,
      items: first.items,
      cursor: first.nextCursor,
      busy: false,
      error: null,
    });
  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [first],
  );
  const items = useMemo(() => {
    const focused = first.focused;
    if (!focused || state.items.some((row) => row.id === focused.id))
      return state.items;
    const time = (row: T) => instantKey(row.updatedAt ?? row.createdAt);
    return [...state.items, focused].sort(
      (a, b) => time(b).localeCompare(time(a)) || b.id.localeCompare(a.id),
    );
  }, [first, state.items]);
  async function loadMore() {
    if (!state.cursor || pending.current || scope?.aborted) return;
    const controller = new AbortController();
    pending.current = controller;
    const signal = scope
      ? AbortSignal.any([controller.signal, scope])
      : controller.signal;
    setState((prev) => ({ ...prev, busy: true, error: null }));
    try {
      const response = await resourceFetch(
        "/resources/navigation/" +
          kind +
          "?" +
          new URLSearchParams({ cursor: state.cursor }),
        { signal },
      );
      if (!response.ok) throw new Error("Page unavailable");
      const page = decode(await response.json());
      if (!signal.aborted)
        setState((prev) =>
          prev.base !== first
            ? prev
            : {
                ...prev,
                busy: false,
                cursor: page.nextCursor,
                items: [
                  ...new Map(
                    [...prev.items, ...page.items].map((row) => [row.id, row]),
                  ).values(),
                ],
              },
        );
    } catch {
      if (!signal.aborted)
        setState((prev) =>
          prev.base !== first
            ? prev
            : { ...prev, busy: false, error: { kind: "unavailable" } },
        );
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }
  return {
    items,
    more: state.cursor ? loadMore : null,
    loading: state.busy,
    error: state.error,
  };
}
