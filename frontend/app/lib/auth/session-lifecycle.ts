/** An account-owned cleanup scope; never shared across requests or users. */
export function createSessionLifecycle() {
  const controller = new AbortController();
  const cleanups = new Set<() => void>();
  return {
    signal: controller.signal,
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
    },
  };
}
