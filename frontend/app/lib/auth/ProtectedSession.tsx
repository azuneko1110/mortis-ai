import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createSessionLifecycle } from "./session-lifecycle";
import { authExpiredEvent } from "./response.client";
import { safeReturnTo } from "./return-to";

type Session = ReturnType<typeof createSessionLifecycle> & {
  end: (reason: "logout" | "expired") => void;
};
const Context = createContext<Session | null>(null);
export const useProtectedSession = () => useContext(Context);

/** Remount by account ID. Clearing this boundary discards all protected route state. */
export function ProtectedSession({ children }: { children: ReactNode }) {
  const [initialLifecycle] = useState(createSessionLifecycle);
  const [lifecycle, setLifecycle] = useState(initialLifecycle);
  const [cleared, setCleared] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const navigating = useRef(false);
  const endScope = (
    scope: ReturnType<typeof createSessionLifecycle>,
    reason: "logout" | "expired",
  ) => {
    if (navigating.current || scope.signal.aborted) return;
    navigating.current = true;
    // Synchronous hiding also keeps pagehide/BFCache snapshots free of private UI.
    if (root.current) root.current.style.display = "none";
    scope.dispose();
    setCleared(true);
    const destination = safeReturnTo(
      window.location.pathname + window.location.search,
    );
    window.location.replace(
      reason === "logout"
        ? "/login"
        : `/login?returnTo=${encodeURIComponent(destination)}`,
    );
  };
  const endRef = useRef(endScope);
  useEffect(() => {
    endRef.current = endScope;
  });
  useEffect(() => {
    // Each effect setup owns its cleanup scope. Strict Mode may have disposed
    // the initial scope while preserving component state. Never revive it.
    const scope = initialLifecycle.signal.aborted
      ? createSessionLifecycle()
      : initialLifecycle;
    // Publish only a still-mounted setup; an earlier replay cannot overwrite it.
    queueMicrotask(() => {
      if (!scope.signal.aborted) setLifecycle(scope);
    });
    const expire = () => {
      endRef.current(scope, "expired");
    };
    const leave = () => {
      if (root.current) root.current.style.display = "none";
      scope.dispose();
      setCleared(true);
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener(authExpiredEvent, expire);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", restore);
    return () => {
      scope.dispose();
      window.removeEventListener(authExpiredEvent, expire);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", restore);
    };
  }, [initialLifecycle]);
  return (
    <Context
      value={{ ...lifecycle, end: (reason) => endScope(lifecycle, reason) }}
    >
      <div ref={root} className="contents">
        {cleared ? null : children}
      </div>
    </Context>
  );
}
