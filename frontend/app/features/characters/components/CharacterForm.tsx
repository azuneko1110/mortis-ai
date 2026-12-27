import { flushSync } from "react-dom";
import {
  ExampleDialogues,
  type ExampleDialoguesHandle,
} from "./ExampleDialogues";
import { InitialRelationship } from "./InitialRelationship";
import { Select } from "~/components/common/Select";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link, useBlocker, useBeforeUnload } from "react-router";
import {
  UserRound,
  Image,
  SlidersHorizontal,
  MessagesSquare,
  FileText,
} from "lucide-react";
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

const emptyCharacterInput: CharacterInput = {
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

const sections = [
  "basic",
  "appearance",
  "behavior",
  "examples",
  "system",
] as const;
type EditorSection = (typeof sections)[number];
const icons = [UserRound, Image, SlidersHorizontal, MessagesSquare, FileText];

export function CharacterForm({
  initial,
  cancelTo,
  disabled,
  onSave,
  onSaved,
  title,
  appearance,
  feedback,
  portraitDirty = false,
}: {
  initial?: CharacterInput;
  cancelTo: string;
  disabled: boolean;
  onSave: (input: CharacterInput, fieldsDirty: boolean) => Promise<boolean>;
  onSaved: () => void;
  title: string;
  appearance: ReactNode;
  feedback?: ReactNode;
  portraitDirty?: boolean;
}) {
  const { t } = useTranslation();
  const prefix = useId();
  const baseline = initial ?? emptyCharacterInput;
  const [input, setInput] = useState<CharacterInput>(baseline);
  const [errors, setErrors] = useState<CharacterErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const [section, setSection] = useState<EditorSection>("basic");
  const [expanded, setExpanded] = useState(false);
  const submitting = useRef(false),
    committed = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const examples = useRef<ExampleDialoguesHandle>(null);
  const nav = useRef<(HTMLButtonElement | null)[]>([]);
  const fieldsDirty = JSON.stringify(input) !== JSON.stringify(baseline);
  const dirty = fieldsDirty || portraitDirty;
  const saveDisabled =
    disabled || submitted || (initial !== undefined && !dirty);
  const blocker = useBlocker(() => dirty && !committed.current);
  useBeforeUnload((event) => {
    if (dirty && !committed.current) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  useEffect(() => {
    if (blocker.state === "blocked") {
      if (submitting.current) blocker.reset();
      else if (window.confirm(t("characters.editor.discard")))
        blocker.proceed();
      else blocker.reset();
    }
  }, [blocker, t]);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saveDisabled || submitting.current) return;
    const nextErrors = validateCharacter(input);
    setErrors(nextErrors);
    const first = Object.keys(nextErrors)[0];
    if (first) {
      flushSync(() =>
        setSection(
          first === "exampleDialogues"
            ? "examples"
            : first === "systemPrompt"
              ? "system"
              : first === "initialRelationship"
                ? "behavior"
                : "basic",
        ),
      );
      if (first === "exampleDialogues") examples.current?.revealInvalid();
      else if (first === "initialRelationship")
        form.current
          ?.querySelector<HTMLElement>('[name="familiarity"]')
          ?.focus();
      else
        form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    submitting.current = true;
    setSubmitted(true);
    try {
      if (await onSave(input, fieldsDirty)) {
        committed.current = true;
        onSaved();
      } else setSubmitted(false);
    } finally {
      submitting.current = false;
    }
  }
  const fields = (names: readonly (keyof typeof characterLimits)[]) =>
    names.map((field) => {
      const id = `${prefix}-${field}`;
      const error = errors[field];
      const props = {
        id,
        name: field,
        disabled: submitted,
        value: input[field],
        maxLength: characterLimits[field],
        required: field === "name",
        "aria-invalid": Boolean(error),
        "aria-describedby": `${id}-hint${error ? ` ${id}-error` : ""}`,
        onChange: (
          event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
        ) => setInput({ ...input, [field]: event.target.value }),
        className: "editor-field mt-2",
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
              className={`${props.className} h-12`}
              type="text"
              autoComplete="off"
            />
          ) : (
            <textarea
              {...props}
              rows={
                field === "description" ? 4 : field === "systemPrompt" ? 12 : 7
              }
              onKeyDown={(event) => {
                if (field === "systemPrompt" && event.key === "Escape")
                  setExpanded(false);
              }}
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
    });
  const panel = (name: EditorSection, children: ReactNode) => (
    <section
      id={`${prefix}-${name}`}
      role="tabpanel"
      aria-labelledby={`${prefix}-tab-${name}`}
      hidden={section !== name}
      className="space-y-6"
    >
      <div>
        <h2 className="text-xl font-bold">
          {t(`characters.editor.${name}.title`)}
        </h2>
        <p className="mt-2 text-sm text-muted">
          {t(`characters.editor.${name}.description`)}
        </p>
      </div>
      {children}
    </section>
  );
  return (
    <section
      className="character-editor flex min-h-0 flex-1 flex-col bg-page"
      aria-labelledby={`${prefix}-title`}
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-9 md:pt-2">
        <div className="mx-auto max-w-[1280px]">
          <h1
            id={`${prefix}-title`}
            ref={heading}
            tabIndex={-1}
            className="page-title mb-6 outline-none"
          >
            {title}
          </h1>
          <div className="grid items-start gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
            <div
              role="tablist"
              aria-label={t("characters.editor.navigation")}
              className="editor-navigation flex gap-1 overflow-x-auto rounded-field bg-card p-2 lg:sticky lg:top-0 lg:flex-col"
            >
              {sections.map((name, index) => {
                const Icon = icons[index];
                return (
                  <button
                    type="button"
                    key={name}
                    id={`${prefix}-tab-${name}`}
                    ref={(el) => {
                      nav.current[index] = el;
                    }}
                    role="tab"
                    aria-selected={section === name}
                    aria-controls={`${prefix}-${name}`}
                    tabIndex={section === name ? 0 : -1}
                    onClick={() => setSection(name)}
                    onKeyDown={(event) => {
                      const next = ["ArrowRight", "ArrowDown"].includes(
                        event.key,
                      )
                        ? (index + 1) % sections.length
                        : ["ArrowLeft", "ArrowUp"].includes(event.key)
                          ? (index + sections.length - 1) % sections.length
                          : event.key === "Home"
                            ? 0
                            : event.key === "End"
                              ? sections.length - 1
                              : null;
                      if (next === null) return;
                      event.preventDefault();
                      setSection(sections[next]);
                      nav.current[next]?.focus();
                    }}
                    className="flex min-h-11 shrink-0 items-center gap-2 rounded-button-md px-3 py-2 text-left text-sm font-medium"
                  >
                    <Icon size={18} aria-hidden="true" />
                    <span className="hidden lg:inline">
                      {t(`characters.editor.${name}.title`)}
                    </span>
                    <span className="lg:hidden">
                      {t(`characters.editor.${name}.short`)}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="min-w-0 rounded-card bg-card p-4 sm:p-6">
              <form
                id={`${prefix}-form`}
                ref={form}
                onSubmit={submit}
                noValidate
                aria-label={t("characters.formLabel")}
                className="character-form"
              >
                {panel("basic", fields(["name", "description", "personality"]))}
                {panel(
                  "behavior",
                  <>
                    <div>
                      <label
                        htmlFor={`${prefix}-initiative`}
                        className="text-sm font-medium"
                      >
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
                      <h2
                        id={`${prefix}-expression-title`}
                        className="text-sm font-bold"
                      >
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
                    {!initial && (
                      <InitialRelationship
                        id={`${prefix}-relationship`}
                        value={input.initialRelationship}
                        disabled={disabled || submitted}
                        invalid={Boolean(errors.initialRelationship)}
                        onChange={(initialRelationship) =>
                          setInput({ ...input, initialRelationship })
                        }
                      />
                    )}
                  </>,
                )}
                {panel(
                  "examples",
                  <ExampleDialogues
                    ref={examples}
                    value={input.exampleDialogues ?? []}
                    disabled={disabled || submitted}
                    invalid={Boolean(errors.exampleDialogues)}
                    onChange={(exampleDialogues) =>
                      setInput({ ...input, exampleDialogues })
                    }
                  />,
                )}
                {panel(
                  "system",
                  <div
                    className={
                      expanded
                        ? "editor-prompt-expanded space-y-4"
                        : "space-y-4"
                    }
                  >
                    <button
                      type="button"
                      aria-expanded={expanded}
                      className="secondary-button min-h-11"
                      onClick={() => {
                        flushSync(() => setExpanded(!expanded));
                        form.current
                          ?.querySelector<HTMLTextAreaElement>(
                            '[name="systemPrompt"]',
                          )
                          ?.focus({ preventScroll: true });
                      }}
                    >
                      {t(
                        expanded
                          ? "characters.editor.collapse"
                          : "characters.editor.expand",
                      )}
                    </button>
                    {fields(["systemPrompt"])}
                  </div>,
                )}
              </form>
              {panel(
                "appearance",
                <fieldset className="min-w-0" disabled={submitted}>
                  {appearance}
                </fieldset>,
              )}
            </div>
          </div>
        </div>
      </div>
      <footer className="editor-save-bar shrink-0 border-t border-line bg-card px-4 py-3 sm:px-6">
        <div className="mx-auto max-w-[1280px]">
          {feedback}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="status" className="text-sm text-muted">
              {t(
                submitted
                  ? "api.saving"
                  : dirty
                    ? "characters.editor.unsaved"
                    : "characters.editor.saved",
              )}
            </p>
            <div className="flex items-center gap-2">
              <Link to={cancelTo} className="secondary-button min-h-12">
                {t("characters.cancel")}
              </Link>
              <button
                form={`${prefix}-form`}
                type="submit"
                disabled={saveDisabled}
                className="brand-button brand-button-page"
              >
                {t(submitted ? "api.saving" : "characters.save")}
              </button>
            </div>
          </div>
        </div>
      </footer>
    </section>
  );
}
