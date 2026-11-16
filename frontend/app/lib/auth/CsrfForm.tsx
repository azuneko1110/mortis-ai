import { useProtectedSession } from "./ProtectedSession";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Form, type FormProps, type FetcherWithComponents } from "react-router";
import { initializeCsrf } from "./login.client";
import { csrfInvalidEvent } from "./response.client";
import { ApiFeedback } from "../../components/common/ApiFeedback";
import type { UiError } from "../api/types";

const Context = createContext<{ token: string | null; error: UiError | null }>({
  token: null,
  error: null,
});
export const useCsrf = () => useContext(Context);
/** One in-memory CSRF scope per mounted authenticated account, never browser storage. */
export function CsrfProvider({ children }: { children: ReactNode }) {
  const sessionSignal = useProtectedSession()?.signal;
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const signal = sessionSignal
      ? AbortSignal.any([controller.signal, sessionSignal])
      : controller.signal;
    void initializeCsrf(signal)
      .then((value) => {
        if (!signal.aborted) setToken(value);
      })
      .catch(() => {
        if (!signal.aborted) setError({ kind: "unavailable" });
      });
    const invalid = () => {
      setToken(null);
      setError({ kind: "csrfInvalid" });
    };
    window.addEventListener(csrfInvalidEvent, invalid);
    return () => {
      controller.abort();
      window.removeEventListener(csrfInvalidEvent, invalid);
    };
  }, [sessionSignal]);
  return (
    <Context value={{ token, error }}>
      <ApiFeedback error={error} />
      {children}
    </Context>
  );
}

/** Native router forms carry the caller token; actions translate it to the backend header. */
export function CsrfForm({
  children,
  fetcher,
  onSubmit,
  ...props
}: FormProps & { fetcher?: Pick<FetcherWithComponents<unknown>, "Form"> }) {
  const { token } = useCsrf();
  const unsafe = (props.method ?? "get").toLowerCase() !== "get";
  const RouterForm = fetcher?.Form ?? Form;
  return (
    <RouterForm
      {...props}
      onSubmit={(event) => {
        if (unsafe && !token) {
          event.preventDefault();
          return;
        }
        onSubmit?.(event);
      }}
    >
      {unsafe && <input type="hidden" name="_csrf" value={token ?? ""} />}
      {children}
    </RouterForm>
  );
}
