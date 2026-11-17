import { useId } from "react";
import { useTranslation } from "react-i18next";
import {
  exampleDialogueLimits,
  type ExampleDialogue,
} from "../types/character";

export function ExampleDialogues({
  value,
  disabled,
  invalid,
  onChange,
}: {
  value: ExampleDialogue[];
  disabled: boolean;
  invalid: boolean;
  onChange: (value: ExampleDialogue[]) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="space-y-3 border-t border-line pt-4"
    >
      <h2 id={`${id}-title`} className="text-sm font-semibold">
        {t("characters.examples.title")}
      </h2>
      <p className="text-xs leading-5 text-muted">
        {t("characters.examples.hint", { limit: exampleDialogueLimits.text })}
      </p>
      <p aria-live="polite" className="text-xs text-muted">
        {t("characters.examples.count", {
          count: value.length,
          max: exampleDialogueLimits.count,
        })}
      </p>
      {value.map((example, index) => (
        <fieldset
          key={index}
          disabled={disabled}
          className="min-w-0 space-y-3 rounded-[10px] border border-line p-3"
        >
          <legend className="px-1 text-sm font-medium">
            {t("characters.examples.number", { count: index + 1 })}
          </legend>
          {(["user", "assistant"] as const).map((role) => {
            const fieldId = `${id}-${index}-${role}`;
            const error =
              invalid &&
              (!example[role].trim() ||
                example[role].trim().length > exampleDialogueLimits.text ||
                example[role].includes("\0"));
            return (
              <div key={role}>
                <label htmlFor={fieldId} className="text-sm font-medium">
                  {t(`characters.examples.${role}`)}
                </label>
                <textarea
                  id={fieldId}
                  name={`exampleDialogues.${index}.${role}`}
                  rows={3}
                  required
                  maxLength={exampleDialogueLimits.text}
                  value={example[role]}
                  aria-invalid={error}
                  aria-describedby={error ? `${id}-error` : undefined}
                  className="mt-1 block w-full rounded-[10px] border border-input-line bg-surface-raised px-3 py-2 text-sm text-ink"
                  onChange={(event) =>
                    onChange(
                      value.map((item, at) =>
                        at === index
                          ? { ...item, [role]: event.target.value }
                          : item,
                      ),
                    )
                  }
                />
              </div>
            );
          })}
          <button
            type="button"
            className="secondary-button"
            aria-label={t("characters.examples.removeNumber", {
              count: index + 1,
            })}
            onClick={() => onChange(value.filter((_, at) => at !== index))}
          >
            {t("characters.examples.remove")}
          </button>
        </fieldset>
      ))}
      {invalid && (
        <p id={`${id}-error`} role="alert" className="text-sm text-ink">
          {t("characters.validation.invalidExamples")}
        </p>
      )}
      <button
        type="button"
        name="exampleDialogues"
        disabled={disabled || value.length >= exampleDialogueLimits.count}
        className="secondary-button disabled:opacity-60"
        onClick={() => onChange([...value, { user: "", assistant: "" }])}
      >
        {t("characters.examples.add")}
      </button>
    </section>
  );
}
