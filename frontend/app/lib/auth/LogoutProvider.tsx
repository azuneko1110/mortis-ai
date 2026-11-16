import {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useCsrf } from "./CsrfForm";
import { useProtectedSession } from "./ProtectedSession";
import {
  LogoutFailure,
  logoutAndVerify,
  type LogoutError,
} from "./logout.client";
import { csrfInvalidEvent } from "./response.client";

const Context = createContext<{
  logout: () => Promise<void>;
  busy: boolean;
  ready: boolean;
  error: LogoutError | null;
} | null>(null);
export const useLogout = () => useContext(Context);
/** Shared by desktop and mobile sidebars, including the synchronous submit lock. */
export function LogoutProvider({ children }: { children: ReactNode }) {
  const { token } = useCsrf();
  const session = useProtectedSession();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LogoutError | null>(null);
  async function logout() {
    if (pending.current || session?.signal.aborted) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    session?.quiesceStreams();
    try {
      const outcome = await logoutAndVerify(token, session?.signal);
      if (!session?.signal.aborted) session?.end(outcome);
    } catch (failure) {
      if (!session?.signal.aborted) {
        const kind =
          failure instanceof LogoutFailure ? failure.kind : "unexpected";
        setError(kind);
        if (kind === "csrfInvalid")
          window.dispatchEvent(new Event(csrfInvalidEvent));
      }
    } finally {
      pending.current = false;
      if (!session?.signal.aborted) setBusy(false);
    }
  }
  return (
    <Context value={{ logout, busy, ready: !!token, error }}>
      {children}
    </Context>
  );
}
