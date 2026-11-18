import { flushSync } from "react-dom";
import { useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  exampleDialogueLimits,
  type ExampleDialogue,
} from "../types/character";
export interface ExampleDialoguesHandle {
  revealInvalid: () => void;
}
export function ExampleDialogues({
  value,
  disabled,
  invalid,
  onChange,
  ref,
}: {
  value: ExampleDialogue[];
  disabled: boolean;
  invalid: boolean;
  onChange: (value: ExampleDialogue[]) => void;
  ref?: Ref<ExampleDialoguesHandle>;
}) {
  const { t } = useTranslation();
  const id = useId();
  const counter = useRef(value.length);
  const [keys, setKeys] = useState(() =>
    value.map((_, index) => `${id}-${index}`),
  );
  const [open, setOpen] = useState<string | null>(keys[0] ?? null);
  const root = useRef<HTMLElement>(null);
  const invalidText = (text: string) =>
    !text.trim() ||
    text.trim().length > exampleDialogueLimits.text ||
    text.includes("\0");
  useImperativeHandle(ref, () => ({
    revealInvalid() {
      const index = value.findIndex(
        (item) => invalidText(item.user) || invalidText(item.assistant),
      );
      const key = keys[Math.max(0, index)];
      flushSync(() => setOpen(key));
      root.current
        ?.querySelector<HTMLElement>(
          `[id="${key}-${index >= 0 && invalidText(value[index].assistant) && !invalidText(value[index].user) ? "assistant" : "user"}"]`,
        )
        ?.focus();
    },
  }));
  return (
    <section
      ref={root}
      className="space-y-4"
      aria-label={t("characters.examples.title")}
    >
      <p className="text-sm text-muted">
        {t("characters.examples.hint", { limit: exampleDialogueLimits.text })}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p aria-live="polite" className="text-sm text-muted">
          {t("characters.examples.count", {
            count: value.length,
            max: exampleDialogueLimits.count,
          })}
        </p>
        <button
          type="button"
          name="exampleDialogues"
          disabled={disabled || value.length >= exampleDialogueLimits.count}
          className="secondary-button min-h-11"
          onClick={() => {
            const key = `${id}-${counter.current++}`;
            flushSync(() => {
              setKeys([...keys, key]);
              setOpen(key);
              onChange([...value, { user: "", assistant: "" }]);
            });
            document.getElementById(`${key}-user`)?.focus();
          }}
        >
          {t("characters.examples.add")}
        </button>
      </div>
      {value.map((example, index) => {
        const key = keys[index];
        return (
          <div key={key} className="rounded-field border border-line">
            <button
              type="button"
              id={`${key}-toggle`}
              aria-expanded={open === key}
              aria-controls={`${key}-panel`}
              className="flex min-h-12 w-full items-center justify-between gap-3 rounded-button-lg p-3 text-left"
              onClick={() => setOpen(open === key ? null : key)}
            >
              <span className="min-w-0">
                <span className="block text-sm font-semibold">
                  {t("characters.examples.number", { count: index + 1 })}
                </span>
                <span className="block truncate text-sm text-muted">
                  {example.user || t("characters.examples.user")}
                </span>
              </span>
              <ChevronDown
                size={18}
                className={`shrink-0 ${open === key ? "rotate-180" : ""}`}
                aria-hidden="true"
              />
            </button>
            <fieldset
              id={`${key}-panel`}
              aria-labelledby={`${key}-toggle`}
              hidden={open !== key}
              disabled={disabled}
              className="min-w-0 space-y-4 px-3 pb-3"
            >
              {(["user", "assistant"] as const).map((role) => (
                <div key={role}>
                  <label
                    htmlFor={`${key}-${role}`}
                    className="text-sm font-medium"
                  >
                    {t(`characters.examples.${role}`)}
                  </label>
                  <textarea
                    id={`${key}-${role}`}
                    name={`exampleDialogues.${index}.${role}`}
                    rows={4}
                    required
                    maxLength={exampleDialogueLimits.text}
                    value={example[role]}
                    aria-invalid={invalid && invalidText(example[role])}
                    aria-describedby={invalid ? `${id}-error` : undefined}
                    className="editor-field mt-2"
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
              ))}
              <button
                type="button"
                className="secondary-button character-delete-action min-h-11"
                aria-label={t("characters.examples.removeNumber", {
                  count: index + 1,
                })}
                onClick={() => {
                  const nextKeys = keys.filter((_, at) => at !== index);
                  const next =
                    nextKeys[Math.min(index, nextKeys.length - 1)] ?? null;
                  flushSync(() => {
                    setKeys(nextKeys);
                    onChange(value.filter((_, at) => at !== index));
                    setOpen(next);
                  });
                  if (next) document.getElementById(`${next}-toggle`)?.focus();
                  else
                    root.current
                      ?.querySelector<HTMLButtonElement>(
                        '[name="exampleDialogues"]',
                      )
                      ?.focus();
                }}
              >
                {t("characters.examples.remove")}
              </button>
            </fieldset>
          </div>
        );
      })}
      {invalid && (
        <p id={`${id}-error`} role="alert" className="text-sm">
          {t("characters.validation.invalidExamples")}
        </p>
      )}
    </section>
  );
}
