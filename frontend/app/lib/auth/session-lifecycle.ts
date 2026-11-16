/** An account-owned cleanup scope; never shared across requests or users. */
export function createSessionLifecycle() {
  const controller = new AbortController();
  const cleanups = new Set<() => void>();
  const streamCleanups = new Set<() => void>();
  return {
    signal: controller.signal,
    registerStreamCleanup(cleanup: () => void) {
      if (controller.signal.aborted) cleanup();
      else streamCleanups.add(cleanup);
      return () => {
        streamCleanups.delete(cleanup);
      };
    },
    quiesceStreams() {
      for (const cleanup of streamCleanups) {
        try {
          cleanup();
        } catch {
          /* Local cleanup never claims remote cancellation. */
        }
      }
    },
    register(cleanup: () => void) {
      if (controller.signal.aborted) cleanup();
      else cleanups.add(cleanup);
      return () => {
        cleanups.delete(cleanup);
      };
    },
    dispose() {
      if (controller.signal.aborted) return;
      controller.abort();
      for (const cleanup of cleanups) {
        try {
          cleanup();
        } catch {
          /* Run remaining cleanup without logging private state. */
        }
      }
      cleanups.clear();
      streamCleanups.clear();
    },
  };
}
