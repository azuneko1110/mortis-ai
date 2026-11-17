import { useTranslation } from "react-i18next";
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

type CsrfState = {
  status: "loading" | "ready" | "failed" | "disposed";
  token: string | null;
  error: UiError | null;
};
const loading: CsrfState = { status: "loading", token: null, error: null };
const disposed: CsrfState = { status: "disposed", token: null, error: null };
const Context = createContext<CsrfState>(loading);
export const useCsrf = () => useContext(Context);
/** One in-memory CSRF scope per mounted authenticated account, never browser storage. */
export function CsrfProvider({ children }: { children: ReactNode }) {
  const sessionSignal = useProtectedSession()?.signal;
  const { t } = useTranslation();
  const [result, setResult] = useState<{
    owner?: AbortSignal;
    state: CsrfState;
  }>({ state: loading });
  // A token from the previous lifecycle is never exposed during replacement.
  const state = sessionSignal?.aborted
    ? disposed
    : result.owner === sessionSignal
      ? result.state
      : loading;
  useEffect(() => {
    if (sessionSignal?.aborted) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      ...(sessionSignal ? [sessionSignal] : []),
      AbortSignal.timeout(10000),
    ]);
    const active = () => !controller.signal.aborted && !sessionSignal?.aborted;
    const publish = (state: CsrfState) => {
      if (active()) setResult({ owner: sessionSignal, state });
    };
    const dispose = () => setResult({ owner: sessionSignal, state: disposed });
    sessionSignal?.addEventListener("abort", dispose, { once: true });
    void initializeCsrf(signal)
      .then((token) => {
        if (!signal.aborted) publish({ status: "ready", token, error: null });
      })
      .catch(() => {
        // A deadline is a visible failure; account/unmount cancellation is not.
        publish({
          status: "failed",
          token: null,
          error: { kind: "unavailable" },
        });
      });
    const invalid = () => {
      controller.abort();
      setResult({
        owner: sessionSignal,
        state: {
          status: "failed",
          token: null,
          error: { kind: "csrfInvalid" },
        },
      });
    };
    window.addEventListener(csrfInvalidEvent, invalid);
    return () => {
      sessionSignal?.removeEventListener("abort", dispose);
      controller.abort();
      window.removeEventListener(csrfInvalidEvent, invalid);
    };
  }, [sessionSignal]);
  return (
    <Context value={state}>
      {state.status === "loading" && (
        <p role="status" className="px-4 py-2 text-sm text-muted">
          {t("auth.sessionInitializing")}
        </p>
      )}
      <ApiFeedback error={state.error} />
      {state.status === "failed" && (
        <button
          type="button"
          className="secondary-button mx-4 my-2"
          onClick={() => window.location.reload()}
        >
          {t("auth.sessionReload")}
        </button>
      )}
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
      <fieldset disabled={unsafe && !token} className="contents">
        {children}
      </fieldset>
    </RouterForm>
  );
}
