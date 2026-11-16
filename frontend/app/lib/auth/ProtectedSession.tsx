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
  const [lifecycle] = useState(createSessionLifecycle);
  const [cleared, setCleared] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const navigating = useRef(false);
  const hide = () => {
    // Synchronous hiding also keeps pagehide/BFCache snapshots free of private UI.
    if (root.current) root.current.style.display = "none";
    lifecycle.dispose();
    setCleared(true);
  };
  const end = (reason: "logout" | "expired") => {
    if (navigating.current) return;
    navigating.current = true;
    hide();
    const destination = safeReturnTo(
      window.location.pathname + window.location.search,
    );
    window.location.replace(
      reason === "logout"
        ? "/login"
        : `/login?returnTo=${encodeURIComponent(destination)}`,
    );
  };
  const endRef = useRef(end);
  useEffect(() => {
    endRef.current = end;
  });
  useEffect(() => {
    const expire = () => endRef.current("expired");
    const leave = () => {
      if (root.current) root.current.style.display = "none";
      lifecycle.dispose();
      setCleared(true);
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener(authExpiredEvent, expire);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", restore);
    return () => {
      lifecycle.dispose();
      window.removeEventListener(authExpiredEvent, expire);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", restore);
    };
  }, [lifecycle]);
  return (
    <Context value={{ ...lifecycle, end }}>
      <div ref={root} className="contents">
        {cleared ? null : children}
      </div>
    </Context>
  );
}
