import type { EventSummary } from "./model";

/** One summary request shared by discovery and the dialog in a character scope. */
export function createSummaryReader<T = EventSummary[]>({
  scope,
  fetch,
  publish,
  failed,
}: {
  scope?: AbortSignal;
  fetch: (signal: AbortSignal) => Promise<T>;
  publish: (events: T) => void;
  failed: () => void;
}) {
  type Job = {
    controller: AbortController;
    dirty: boolean;
    promise: Promise<T>;
  };
  let current: Job | undefined;
  function read(invalidate = false): Promise<T> {
    if (scope?.aborted)
      return Promise.reject(new DOMException("Aborted", "AbortError"));
    if (current) {
      if (invalidate) current.dirty = true;
      return current.promise;
    }
    const job = { controller: new AbortController(), dirty: false } as Job;
    const signal = AbortSignal.any([
      job.controller.signal,
      ...(scope ? [scope] : []),
    ]);
    current = job;
    job.promise = (async () => {
      try {
        let events: T;
        do {
          job.dirty = false;
          events = await fetch(signal);
          if (signal.aborted || current !== job)
            throw new DOMException("Aborted", "AbortError");
          // A confirmed state changed during the GET. Read again before publishing
          // rather than exposing stale eligibility or running parallel requests.
        } while (job.dirty);
        publish(events);
        return events;
      } catch (error) {
        if (!signal.aborted && current === job) failed();
        throw error;
      } finally {
        if (current === job) current = undefined;
      }
    })();
    return job.promise;
  }
  return {
    read,
    dispose() {
      current?.controller.abort();
      current = undefined;
    },
  };
}
