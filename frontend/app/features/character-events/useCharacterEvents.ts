import { useEffect, useRef, useState } from "react";
import { useCsrf } from "~/lib/auth/CsrfForm";
import { useProtectedSession } from "~/lib/auth/ProtectedSession";
import { resourceFetch } from "~/lib/auth/response.client";
import type { UiError } from "~/lib/api/types";
import { stateView } from "../character-state/model";
import {
  confirmedCharacterState,
  type ConfirmedState,
} from "../character-state/progressionRefresh";
import {
  detail,
  resolution,
  summaries,
  operation,
  object,
  type EventDetail,
  type EventSummary,
  type Operation,
  type Relationship,
} from "./model";

class RequestError extends Error {
  constructor(
    readonly ui: UiError,
    readonly uncertain = false,
  ) {
    super(ui.kind);
  }
}
export function useCharacterEvents(characterId: string, accountId: string) {
  const { token } = useCsrf();
  const session = useProtectedSession();
  const [events, setEvents] = useState<EventSummary[]>([]);
  const [scene, setScene] = useState<EventDetail | null>(null);
  const [current, setCurrent] = useState<Relationship | null>(null);
  const [stateError, setStateError] = useState<UiError | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [intent, setIntent] = useState<Operation | null>(null);
  const pending = useRef<Operation | null>(null);
  const currentVersion = useRef(-1),
    listRevision = useRef(0),
    stateRevision = useRef(0);
  const accountScope = session?.signal;
  function acceptCurrent(value: Relationship) {
    if (value.version < currentVersion.current) return;
    currentVersion.current = value.version;
    setCurrent(value);
  }
  const lock = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const key = `mortis:event-operation:v1:${accountId}:${characterId}`;
  const base = `/resources/character-events/${encodeURIComponent(characterId)}`;
  function remember(value: Operation | null) {
    pending.current = value;
    setIntent(value);
    // Store operation identity only, never story text, tokens, rewards, or state.
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  }
  async function request(
    query: string,
    signal: AbortSignal,
    input?: Operation,
  ) {
    let response: Response;
    try {
      response = await resourceFetch(base + query, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
        ...(input
          ? {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-CSRF-TOKEN": token ?? "",
              },
              body: JSON.stringify(input),
            }
          : {}),
      });
    } catch {
      throw new RequestError({ kind: "network" }, true);
    }
    let value: unknown;
    try {
      value = await response.json();
    } catch {
      throw new RequestError({ kind: "unexpected" }, true);
    }
    if (!response.ok || (object(value) && value.error)) {
      const ui =
        object(value) &&
        object(value.error) &&
        typeof value.error.kind === "string"
          ? (value.error as unknown as UiError)
          : { kind: "unexpected" as const };
      throw new RequestError(ui, response.status >= 500);
    }
    if (!object(value)) throw new RequestError({ kind: "unexpected" }, true);
    return value;
  }
  async function readDetail(eventId: string, signal: AbortSignal) {
    const next = detail(
      (await request(`?eventId=${encodeURIComponent(eventId)}`, signal)).detail,
    );
    if (
      next.event.eventId !== eventId ||
      (next.resolution && next.resolution.characterId !== characterId)
    )
      throw new RequestError({ kind: "unexpected" }, true);
    return next;
  }
  async function refreshSummaries(signal: AbortSignal) {
    const revision = ++listRevision.current;
    const data = await request("", signal);
    if (!signal.aborted && revision === listRevision.current)
      setEvents(summaries(data.events));
  }
  async function refresh(signal: AbortSignal) {
    const revision = ++stateRevision.current;
    // Refresh reads settle together; confirmed state invalidation cannot be
    // overwritten by an older in-flight response.
    const results = await Promise.allSettled([
      refreshSummaries(signal),
      request("?state=1", signal)
        .then((data) => {
          const next = stateView(data.state);
          if (next.characterId !== characterId) throw new Error();
          if (!signal.aborted && revision === stateRevision.current) {
            acceptCurrent(next.relationship);
            setStateError(null);
          }
        })
        .catch((caught) => {
          if (!signal.aborted && revision === stateRevision.current) {
            setCurrent(null);
            setStateError(
              caught instanceof RequestError
                ? caught.ui
                : { kind: "unexpected" },
            );
          }
        }),
    ]);
    if (results[0].status === "rejected") throw results[0].reason;
  }
  useEffect(() => {
    let invalidation: AbortController | undefined;
    const listener = (event: Event) => {
      const value = (event as CustomEvent<ConfirmedState>).detail;
      if (
        !value ||
        value.scope !== accountScope ||
        accountScope?.aborted ||
        value.state?.characterId !== characterId
      )
        return;
      let next;
      try {
        next = stateView(value.state);
      } catch {
        return;
      }
      if (next.relationship.version < currentVersion.current) return;
      ++stateRevision.current;
      acceptCurrent(next.relationship);
      setStateError(null);
      invalidation?.abort();
      const scope = new AbortController();
      invalidation = scope;
      const signal = AbortSignal.any([
        scope.signal,
        ...(accountScope ? [accountScope] : []),
      ]);
      // Preserve scene, pending operation and historical receipt. Only current
      // relationship and server-derived list eligibility are refreshed.
      void refreshSummaries(signal).catch(() => {
        /* Reopening always reads again. */
      });
    };
    window.addEventListener(confirmedCharacterState, listener);
    return () => {
      window.removeEventListener(confirmedCharacterState, listener);
      invalidation?.abort();
    };
    // Character/account scope is fixed for this keyed panel; GET helpers and refs
    // carry no mutable operation payload or authentication token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [characterId, accountScope]);
  async function work(run: (signal: AbortSignal) => Promise<void>) {
    if (lock.current || session?.signal.aborted) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    const scope = new AbortController();
    controller.current = scope;
    const signal = AbortSignal.any([
      scope.signal,
      ...(session ? [session.signal] : []),
    ]);
    try {
      await run(signal);
    } catch (caught) {
      if (!signal.aborted)
        setError(
          caught instanceof RequestError ? caught.ui : { kind: "unexpected" },
        );
    } finally {
      if (controller.current === scope) {
        lock.current = false;
        if (!signal.aborted) setBusy(false);
      }
    }
  }
  function reconcile(next: EventDetail, op: Operation) {
    const same =
      next.event.epoch === op.epoch &&
      next.event.attemptId === op.attemptId &&
      next.event.definitionVersion === op.definitionVersion;
    if (same && next.event.status === "COMPLETED") {
      remember(null);
      if (op.choiceId && next.resolution?.choiceId !== op.choiceId)
        setError({ kind: "eventResolutionConflict" });
      return true;
    }
    if (same && next.event.status === "IN_PROGRESS" && !op.choiceId) {
      remember(null);
      return true;
    }
    if (
      next.event.epoch !== op.epoch ||
      next.event.definitionVersion !== op.definitionVersion ||
      (next.event.attemptId && next.event.attemptId !== op.attemptId) ||
      (op.choiceId && next.event.status !== "IN_PROGRESS")
    ) {
      remember(null);
      setError({ kind: "eventStaleAttempt" });
      return true;
    }
    return false;
  }
  async function send(op: Operation, signal: AbortSignal) {
    // Identity is persisted before sending. If storage is blocked no write is sent.
    remember(op);
    try {
      const data = await request("", signal, op);
      if (signal.aborted) return;
      if (op.choiceId) {
        const receipt = resolution(data.resolution);
        if (
          receipt.characterId !== characterId ||
          receipt.eventId !== op.eventId ||
          receipt.attemptId !== op.attemptId ||
          receipt.epoch !== op.epoch ||
          receipt.definitionVersion !== op.definitionVersion ||
          receipt.choiceId !== op.choiceId
        )
          throw new RequestError({ kind: "unexpected" }, true);
        setScene({
          event: {
            eventId: receipt.eventId,
            title: receipt.title,
            definitionVersion: receipt.definitionVersion,
            epoch: receipt.epoch,
            attemptId: receipt.attemptId,
            status: "COMPLETED",
            available: false,
            completed: true,
          },
          introduction: null,
          choices: [],
          resolution: receipt,
        });
      } else {
        const next = detail(data.detail);
        if (
          next.event.eventId !== op.eventId ||
          next.event.attemptId !== op.attemptId ||
          next.event.epoch !== op.epoch ||
          next.event.definitionVersion !== op.definitionVersion
        )
          throw new RequestError({ kind: "unexpected" }, true);
        setScene(next);
      }
      remember(null);
      await refresh(signal);
    } catch (caught) {
      if (signal.aborted) return;
      // Reads can prove a commit or reset; a failed read leaves the exact intent
      // pending. Competing choices stay unavailable until it is reconciled.
      try {
        const next = await readDetail(op.eventId, signal);
        if (signal.aborted) return;
        setScene(next);
        const settled = reconcile(next, op);
        if (!settled && caught instanceof RequestError && !caught.uncertain)
          remember(null);
        if (settled && next.event.status === "COMPLETED") {
          await refresh(signal);
          return;
        }
      } catch {
        /* Keep uncertain identity when reconciliation is unavailable. */
      }
      throw caught;
    }
  }
  useEffect(() => {
    // Strict Mode can dispose an earlier setup without replacing refs.
    lock.current = false;
    void work(async (signal) => {
      let stored: Operation | null = null;
      try {
        const raw = sessionStorage.getItem(key);
        if (raw) stored = operation(JSON.parse(raw));
      } catch {
        /* Ignore malformed/disabled browser storage on reads. */
      }
      if (stored) {
        pending.current = stored;
        setIntent(stored);
      }
      await refresh(signal);
      if (stored) {
        const next = await readDetail(stored.eventId, signal);
        if (!signal.aborted) {
          setScene(next);
          reconcile(next, stored);
        }
      }
    });
    return () => controller.current?.abort();
    // This hook is mounted with a key scoped to account + character; all work is
    // aborted on disposal. Opening again always reads authoritative server data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function open(event: EventSummary) {
    if (pending.current) return;
    void work(async (signal) => {
      const next = await readDetail(event.eventId, signal);
      if (signal.aborted) return;
      setScene(next);
      if (next.event.status !== "AVAILABLE") return;
      // Continue/View result must never turn into a new start after a reset.
      // A stale Start listing also needs explicit review of the new epoch/version.
      if (
        !event.available ||
        next.event.epoch !== event.epoch ||
        next.event.definitionVersion !== event.definitionVersion
      ) {
        setError({ kind: "eventStaleAttempt" });
        await refresh(signal);
        return;
      }
      if (!token) throw new RequestError({ kind: "csrfInvalid" });
      await send(
        {
          eventId: event.eventId,
          definitionVersion: next.event.definitionVersion,
          epoch: next.event.epoch,
          attemptId: crypto.randomUUID(),
        },
        signal,
      );
    });
  }
  function choose(choiceId: string) {
    if (
      pending.current ||
      !scene ||
      scene.event.status !== "IN_PROGRESS" ||
      !scene.event.attemptId ||
      !token
    )
      return;
    const { eventId, definitionVersion, epoch, attemptId } = scene.event;
    void work((signal) =>
      send(
        { eventId, definitionVersion, epoch, attemptId: attemptId!, choiceId },
        signal,
      ),
    );
  }
  function retry() {
    void work(async (signal) => {
      const op = pending.current;
      if (!op) {
        await refresh(signal);
        return;
      }
      const next = await readDetail(op.eventId, signal);
      if (signal.aborted) return;
      setScene(next);
      if (reconcile(next, op)) {
        await refresh(signal);
        return;
      }
      if (!token) throw new RequestError({ kind: "csrfInvalid" });
      await send(op, signal);
    });
  }
  return {
    events,
    scene,
    current,
    stateError,
    error,
    busy,
    intent,
    canSubmit: !!token,
    open,
    choose,
    retry,
    back: () => {
      if (!busy && !pending.current) setScene(null);
    },
  };
}
