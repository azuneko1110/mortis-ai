import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/** False on the server and during hydration, so local times can start out equal on both sides. */
export const useHydrated = () =>
  useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
