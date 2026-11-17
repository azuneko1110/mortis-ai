import { ExampleDialogues } from "./ExampleDialogues";
import { Select } from "~/components/common/Select";
import { useId, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import {
  initiativeLevels,
  expressionStyles,
  responseLengths,
  characterLimits,
  type CharacterInput,
} from "../types/character";
import {
  validateCharacter,
  type CharacterErrors,
} from "../state/characterState";

export const emptyCharacterInput: CharacterInput = {
  name: "",
  description: "",
  avatar: null,
  personality: "",
  systemPrompt: "",
  exampleDialogues: [],
  initiative: "MEDIUM",
  expressionStyle: "DIALOGUE",
  responseLength: "MEDIUM",
  internalMonologueEnabled: false,
};

export function CharacterForm({
  initial = emptyCharacterInput,
  cancelTo,
  disabled,
  onSave,
}: {
  initial?: CharacterInput;
  cancelTo: string;
  disabled: boolean;
  onSave: (input: CharacterInput) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const prefix = useId();
  const [input, setInput] = useState<CharacterInput>(initial);
  const [errors, setErrors] = useState<CharacterErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const submitting = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled || submitting.current) return;
    const nextErrors = validateCharacter(input);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      form.current
        ?.querySelector<HTMLElement>(
          Object.keys(nextErrors)[0] === "exampleDialogues"
            ? 'textarea[name^="exampleDialogues."]'
            : `[name="${Object.keys(nextErrors)[0]}"]`,
        )
        ?.focus();
      return;
    }
    submitting.current = true;
    setSubmitted(true);
    try {
      if (!(await onSave(input))) setSubmitted(false);
    } finally {
      submitting.current = false;
    }
  }
  const textFields = [
    "name",
    "description",
    "personality",
    "systemPrompt",
  ] as const;
  return (
    <form
      ref={form}
      onSubmit={submit}
      noValidate
      aria-label={t("characters.formLabel")}
      className="character-form max-w-2xl space-y-4"
    >
      <p className="text-sm leading-6 text-muted">
        {t("characters.demoNotice")}
      </p>
      {textFields.map((field) => {
        const id = `${prefix}-${field}`;
        const error = errors[field];
        const props = {
          id,
          name: field,
          value: input[field],
          maxLength: characterLimits[field],
          required: field === "name",
          "aria-invalid": Boolean(error),
          "aria-describedby": `${id}-hint${error ? ` ${id}-error` : ""}`,
          onChange: (
            event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
          ) => setInput({ ...input, [field]: event.target.value }),
          className:
            "mt-1 block w-full rounded-[10px] border border-input-line bg-surface-raised px-3 py-2 text-sm text-ink",
        };
        return (
          <div key={field}>
            <label htmlFor={id} className="text-sm font-medium">
              {t(`characters.${field}`)}
              {field === "name" && (
                <span className="ml-1 text-muted">
                  {t("characters.requiredMark")}
                </span>
              )}
            </label>
            {field === "name" ? (
              <input
                {...props}
                className={`${props.className} h-10`}
                type="text"
                autoComplete="off"
              />
            ) : (
              <textarea
                {...props}
                rows={
                  field === "description" ? 2 : field === "systemPrompt" ? 4 : 3
                }
              />
            )}
            <p id={`${id}-hint`} className="mt-1 text-xs text-muted">
              {t("characters.limitHint", { count: characterLimits[field] })}
            </p>
            {error && (
              <p
                id={`${id}-error`}
                role="alert"
                className="mt-1 text-sm text-ink"
              >
                {t(`characters.validation.${error}`, {
                  count: characterLimits[field],
                })}
              </p>
            )}
          </div>
        );
      })}
      <ExampleDialogues
        value={input.exampleDialogues ?? []}
        disabled={disabled || submitted}
        invalid={Boolean(errors.exampleDialogues)}
        onChange={(exampleDialogues) =>
          setInput({ ...input, exampleDialogues })
        }
      />
      <div>
        <label htmlFor={`${prefix}-initiative`} className="text-sm font-medium">
          {t("characters.initiative.label")}
        </label>
        <Select
          id={`${prefix}-initiative`}
          name="initiative"
          value={input.initiative ?? "LOW"}
          disabled={disabled || submitted}
          aria-describedby={`${prefix}-initiative-hint`}
          className="mt-1 w-full"
          onChange={(event) =>
            setInput({
              ...input,
              initiative:
                initiativeLevels.find(
                  (level) => level === event.target.value,
                ) ?? "LOW",
            })
          }
        >
          {initiativeLevels.map((level) => (
            <option key={level} value={level}>
              {t(`characters.initiative.${level}`)}
            </option>
          ))}
        </Select>
        <p
          id={`${prefix}-initiative-hint`}
          className="mt-1 text-xs leading-5 text-muted"
        >
          {t("characters.initiative.hint")}
        </p>
      </div>
      <section
        aria-labelledby={`${prefix}-expression-title`}
        className="space-y-3 border-t border-line pt-4"
      >
        <h2 id={`${prefix}-expression-title`} className="text-sm font-semibold">
          {t("characters.expression.title")}
        </h2>
        <p
          id={`${prefix}-expression-hint`}
          className="text-xs leading-5 text-muted"
        >
          {t("characters.expression.hint")}
        </p>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div>
            <label
              htmlFor={`${prefix}-expressionStyle`}
              className="text-sm font-medium"
            >
              {t("characters.expression.style")}
            </label>
            <Select
              id={`${prefix}-expressionStyle`}
              name="expressionStyle"
              disabled={disabled || submitted}
              value={input.expressionStyle ?? "DIALOGUE"}
              aria-describedby={`${prefix}-expression-hint`}
              className="mt-1 w-full"
              onChange={(event) =>
                setInput({
                  ...input,
                  expressionStyle:
                    expressionStyles.find(
                      (style) => style === event.target.value,
                    ) ?? "DIALOGUE",
                })
              }
            >
              {expressionStyles.map((style) => (
                <option key={style} value={style}>
                  {t(`characters.expression.styles.${style}`)}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label
              htmlFor={`${prefix}-responseLength`}
              className="text-sm font-medium"
            >
              {t("characters.expression.length")}
            </label>
            <Select
              id={`${prefix}-responseLength`}
              name="responseLength"
              disabled={disabled || submitted}
              value={input.responseLength ?? "MEDIUM"}
              aria-describedby={`${prefix}-expression-hint`}
              className="mt-1 w-full"
              onChange={(event) =>
                setInput({
                  ...input,
                  responseLength:
                    responseLengths.find(
                      (length) => length === event.target.value,
                    ) ?? "MEDIUM",
                })
              }
            >
              {responseLengths.map((length) => (
                <option key={length} value={length}>
                  {t(`characters.expression.lengths.${length}`)}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <div className="flex items-center justify-between gap-4 border-t border-line py-3">
          <div className="min-w-0">
            <label
              htmlFor={`${prefix}-monologue`}
              className="text-sm font-medium"
            >
              {t("characters.expression.monologue")}
            </label>
            <p
              id={`${prefix}-monologue-hint`}
              className="mt-1 text-xs leading-5 text-muted"
            >
              {t("characters.expression.monologueHint")}
            </p>
          </div>
          <input
            type="checkbox"
            id={`${prefix}-monologue`}
            disabled={disabled || submitted}
            name="internalMonologueEnabled"
            checked={input.internalMonologueEnabled ?? false}
            aria-describedby={`${prefix}-monologue-hint`}
            onChange={(event) =>
              setInput({
                ...input,
                internalMonologueEnabled: event.target.checked,
              })
            }
          />
        </div>
      </section>
      <div className="flex flex-wrap items-center gap-3 pb-4">
        <button
          type="submit"
          disabled={disabled || submitted}
          className="primary-button px-5 py-2.5 text-sm disabled:opacity-60"
        >
          {t(submitted ? "api.saving" : "characters.save")}
        </button>
        <Link to={cancelTo} className="secondary-button">
          {t("characters.cancel")}
        </Link>
      </div>
    </form>
  );
}
