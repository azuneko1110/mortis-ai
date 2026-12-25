import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCsrf } from "~/lib/auth/CsrfForm";
import { changePassword, type PasswordError } from "~/lib/auth/password.client";
import { useProtectedSession } from "~/lib/auth/ProtectedSession";
import { csrfInvalidEvent } from "~/lib/auth/response.client";

const minLength = 15;
const fields = ["current", "next", "confirm"] as const;
type Field = (typeof fields)[number];
type Problem = PasswordError | "mismatch";
const invalidField: Partial<Record<Problem, Field>> = {
  invalid_current_password: "current",
  invalid_new_password: "next",
  mismatch: "confirm",
};

export function ChangePassword() {
  const { t } = useTranslation();
  const { token } = useCsrf();
  const session = useProtectedSession();
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [values, setValues] = useState({ current: "", next: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Problem | null>(null);

  function fail(problem: Problem) {
    setError(problem);
    const field = invalidField[problem];
    if (field)
      form.current?.querySelector<HTMLInputElement>(`[name=${field}]`)?.focus();
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !token) return;
    if (!values.current) return fail("invalid_current_password");
    if (values.next.length < minLength || values.next === values.current)
      return fail("invalid_new_password");
    if (values.next !== values.confirm) return fail("mismatch");
    setError(null);
    setBusy(true);
    const problem = await changePassword(
      token,
      values.current,
      values.next,
      session?.signal,
    );
    if (session?.signal.aborted) return;
    // The backend ended every session, so continue at a clean sign-in page.
    if (!problem) return session?.end("logout");
    if (problem === "unauthenticated") return session?.end("expired");
    setBusy(false);
    fail(problem);
    if (problem === "csrf_invalid")
      window.dispatchEvent(new Event(csrfInvalidEvent));
  }

  return (
    <form ref={form} noValidate onSubmit={submit} className="py-5">
      <h3 className="text-sm font-medium">{t("settings.password.title")}</h3>
      <p id={`${id}-hint`} className="mt-1 text-sm leading-6 text-muted">
        {t("settings.password.description")}
      </p>
      <div className="mt-4 flex max-w-sm flex-col gap-4">
        {fields.map((field) => (
          <div key={field}>
            <label
              htmlFor={`${id}-${field}`}
              className="mb-2 block text-sm font-medium"
            >
              {t(`settings.password.${field}`)}
            </label>
            <input
              id={`${id}-${field}`}
              name={field}
              type="password"
              autoComplete={
                field === "current" ? "current-password" : "new-password"
              }
              required
              maxLength={1024}
              value={values[field]}
              readOnly={busy}
              onChange={(event) => {
                setValues({ ...values, [field]: event.target.value });
                setError(null);
              }}
              aria-invalid={!!error && invalidField[error] === field}
              aria-describedby={
                error && invalidField[error] === field
                  ? `${id}-error`
                  : field === "next"
                    ? `${id}-hint`
                    : undefined
              }
              className="text-field"
            />
          </div>
        ))}
        {error && (
          <p id={`${id}-error`} role="alert" className="text-sm text-ink">
            {t(`settings.password.errors.${error}`)}
          </p>
        )}
        <button
          type="submit"
          disabled={busy || !token}
          className="secondary-button self-start"
        >
          {t(busy ? "settings.password.saving" : "settings.password.save")}
        </button>
      </div>
    </form>
  );
}
