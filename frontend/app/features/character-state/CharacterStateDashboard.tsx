import { NaturalInvitationSettings } from "./NaturalInvitationSettings";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Link, useBeforeUnload, useNavigation, useSubmit } from "react-router";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  Check,
  Clock3,
  Heart,
  Info,
  LoaderCircle,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { CsrfForm as Form, useCsrf } from "~/lib/auth/CsrfForm";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { BasicProgressionSettings } from "./BasicProgressionSettings";
import { Select } from "~/components/common/Select";
import type { UiError } from "~/lib/api/types";
import {
  moods,
  stages,
  stateModes,
  type Evaluation,
  type Mood,
  type Stage,
  type StateMode,
  type StateView,
} from "./model";

function draftOf(state: StateView) {
  return {
    familiarity: String(state.relationship.familiarity),
    trust: String(state.relationship.trust),
    stage: state.relationship.stage,
    mood: state.emotion.mood,
    intensity: String(state.emotion.intensity),
    mode: state.settings.mode,
    basicProgressionEnabled: state.settings.basicProgressionEnabled,
    naturalEventInvitationsEnabled:
      state.settings.naturalEventInvitationsEnabled,
  };
}
const card = "rounded-card border border-border-subtle bg-card p-4 sm:p-6";

export function CharacterStateDashboard({
  state,
  jobs,
  requestId,
  savedState,
  loadError,
  actionError,
}: {
  state: StateView;
  jobs: Evaluation[];
  requestId: string;
  savedState: StateView | null;
  loadError: UiError | null;
  actionError: UiError | null;
}) {
  const { t } = useTranslation();
  const id = useId();
  const saveForm = `${id}-save`,
    evaluateForm = `${id}-evaluate`;
  const navigation = useNavigation();
  const submit = useSubmit();
  const { token } = useCsrf();
  const busy = navigation.state !== "idle";
  const disabled = busy || !!loadError;
  const [editor, setEditor] = useState(() => ({
    source: state,
    result: savedState,
    baseline: state,
    draft: draftOf(state),
    refreshRequested: false,
  }));
  const dirty =
    JSON.stringify(editor.draft) !== JSON.stringify(draftOf(editor.baseline));
  // Reconcile router results before rendering controls. Background revalidation
  // and failed writes keep dirty drafts and their original optimistic versions.
  if (editor.source !== state || editor.result !== savedState) {
    const committed = savedState && editor.result !== savedState;
    const accepted = committed
      ? savedState
      : editor.refreshRequested || (!dirty && !actionError)
        ? state
        : null;
    setEditor({
      ...editor,
      source: state,
      result: savedState,
      refreshRequested: false,
      baseline: accepted ?? editor.baseline,
      draft: accepted ? draftOf(accepted) : editor.draft,
    });
  }
  const { draft, baseline } = editor;
  const update = <K extends keyof typeof draft>(
    key: K,
    value: (typeof draft)[K],
  ) =>
    setEditor((current) => ({
      ...current,
      draft: { ...current.draft, [key]: value },
    }));
  const heading = useRef<HTMLHeadingElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const resetButton = useRef<HTMLButtonElement>(null),
    refreshButton = useRef<HTMLButtonElement>(null);
  const submitting = useRef(false);
  const [confirmation, setConfirmation] = useState<"reset" | "refresh">(
    "reset",
  );
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!busy) submitting.current = false;
  }, [busy, requestId, actionError]);
  useEffect(() => {
    // Action data can arrive before loader revalidation finishes. Wait until
    // controls are enabled so onClose can restore focus to the trigger.
    if (savedState && !busy && dialog.current?.open) dialog.current.close();
  }, [savedState, busy]);
  useBeforeUnload((event) => {
    if (dirty) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  function guard(event: FormEvent<HTMLFormElement>) {
    if (disabled || submitting.current) {
      event.preventDefault();
      return;
    }
    submitting.current = true;
  }
  function ask(mode: "reset" | "refresh") {
    setConfirmation(mode);
    dialog.current?.showModal();
    dialog.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }
  function refresh() {
    if (disabled || submitting.current) return;
    submitting.current = true;
    setEditor((current) => ({ ...current, refreshRequested: true }));
    dialog.current?.close();
    void submit(null, { method: "get" });
  }
  const versions = (
    <>
      <input
        type="hidden"
        name="relationshipVersion"
        value={baseline.relationship.version}
      />
      <input
        type="hidden"
        name="emotionVersion"
        value={baseline.emotion.version}
      />
      <input
        type="hidden"
        name="settingsVersion"
        value={baseline.settings.version}
      />
    </>
  );
  const neutral = draft.mood === "NEUTRAL";
  const evaluating = jobs.some(
    (job) => job.status === "queued" || job.status === "running",
  );
  const evaluationNeedsSave = dirty || baseline.settings.mode !== draft.mode;
  const evaluationDisabled =
    disabled ||
    !token ||
    evaluating ||
    evaluationNeedsSave ||
    baseline.settings.mode !== "LLM_ASSISTED";
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="character-state-dashboard flex min-h-0 flex-1 flex-col overflow-hidden bg-page"
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8 sm:py-8">
        <div className="mx-auto w-full max-w-[960px] space-y-5 sm:space-y-6">
          <header>
            <Link
              to={`/characters/${state.characterId}`}
              className="mb-3 inline-flex min-h-11 items-center gap-2 rounded-button-md text-sm text-muted hover:text-ink"
            >
              <ArrowLeft size={18} aria-hidden="true" />
              {t("characterState.back")}
            </Link>
            <h1
              ref={heading}
              id={`${id}-title`}
              tabIndex={-1}
              className="text-2xl font-semibold tracking-tight text-text-primary outline-none sm:text-3xl"
            >
              {t("characterState.title")}
            </h1>
            <p className="mt-2 text-sm leading-6 text-text-secondary">
              {t("characterState.subtitle")}
            </p>
          </header>
          <div className="flex items-start gap-3 text-sm leading-6 text-text-secondary">
            <Info
              size={18}
              className="mt-1 shrink-0 text-brand-soft"
              aria-hidden="true"
            />
            <p>{t("characterState.description")}</p>
          </div>
          <ApiFeedback error={loadError} retry />
          <ApiFeedback error={actionError} />
          {/* A separate form owner keeps evaluation explicit, even inside the save card. */}
          <Form
            id={evaluateForm}
            method="post"
            className="contents"
            onSubmit={guard}
          >
            <input type="hidden" name="intent" value="evaluate" />
            <input type="hidden" name="requestId" value={requestId} />
          </Form>
          <div className="grid gap-4 sm:gap-6">
            <Form
              id={saveForm}
              method="post"
              className="contents"
              onSubmit={guard}
            >
              <input type="hidden" name="intent" value="save" />
              {versions}
              <fieldset disabled={disabled} className={`${card} min-w-0`}>
                <legend className="sr-only">
                  {t("characterState.relationship")}
                </legend>
                <h2 className="mb-5 flex items-center gap-3 text-lg font-semibold text-text-primary">
                  <Heart
                    size={20}
                    className="text-brand-soft"
                    aria-hidden="true"
                  />
                  {t("characterState.relationship")}
                </h2>
                <label
                  className="mb-2 block text-sm font-medium"
                  htmlFor={`${id}-stage`}
                >
                  {t("characterState.stage")}
                </label>
                <Select
                  id={`${id}-stage`}
                  name="stage"
                  className="w-full"
                  value={draft.stage}
                  onChange={(event) =>
                    update("stage", event.target.value as Stage)
                  }
                  aria-describedby={`${id}-stage-help ${id}-manual-stage-help`}
                >
                  {stages.map((stage) => (
                    <option key={stage} value={stage}>
                      {t(`characterState.stages.${stage}`)}
                    </option>
                  ))}
                </Select>
                <p
                  id={`${id}-manual-stage-help`}
                  className="mt-2 text-sm leading-6 text-text-secondary"
                >
                  {t("characterState.manualStageHelp")}
                </p>
                <div className="my-5 grid gap-4 sm:grid-cols-2">
                  {(["familiarity", "trust"] as const).map((field) => (
                    <div key={field}>
                      <label
                        className="mb-2 block text-sm font-medium"
                        htmlFor={`${id}-${field}`}
                      >
                        {t(`characterState.${field}`)}
                      </label>
                      <input
                        id={`${id}-${field}`}
                        name={field}
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        required
                        value={draft[field]}
                        onChange={(event) => update(field, event.target.value)}
                        className="state-field h-action"
                      />
                    </div>
                  ))}
                </div>
                <div className="border-t border-border-subtle pt-4 text-sm text-text-secondary">
                  <p id={`${id}-stage-help`} className="mb-3 leading-6">
                    {t("characterState.stageRule")}
                  </p>
                  <table className="w-full text-left text-xs leading-6 sm:text-sm">
                    <caption className="sr-only">
                      {t("characterState.promotionRequirements")}
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col" className="font-medium">
                          {t("characterState.stage")}
                        </th>
                        <th scope="col" className="font-medium">
                          {t("characterState.familiarity")}
                        </th>
                        <th scope="col" className="font-medium">
                          {t("characterState.trust")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {(
                        [
                          ["ACQUAINTANCE", 10, 10],
                          ["FAMILIAR", 35, 25],
                          ["CLOSE", 70, 60],
                        ] as const
                      ).map(([stage, familiarity, trust]) => (
                        <tr key={stage}>
                          <th scope="row" className="font-normal">
                            {t(`characterState.stages.${stage}`)}
                          </th>
                          <td>{familiarity}</td>
                          <td>{trust}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <BasicProgressionSettings
                  enabled={draft.basicProgressionEnabled}
                  mode={draft.mode}
                  saved={baseline.settings}
                  onChange={(value) => update("basicProgressionEnabled", value)}
                />
                <NaturalInvitationSettings
                  enabled={draft.naturalEventInvitationsEnabled}
                  saved={baseline.settings.naturalEventInvitationsEnabled}
                  onChange={(value) =>
                    update("naturalEventInvitationsEnabled", value)
                  }
                />
              </fieldset>
              <fieldset disabled={disabled} className={`${card} min-w-0`}>
                <legend className="sr-only">
                  {t("characterState.emotion")}
                </legend>
                <h2 className="mb-5 flex items-center gap-3 text-lg font-semibold text-text-primary">
                  <SlidersHorizontal
                    size={20}
                    className="text-brand-soft"
                    aria-hidden="true"
                  />
                  {t("characterState.emotion")}
                </h2>
                <label
                  className="mb-2 block text-sm font-medium"
                  htmlFor={`${id}-mood`}
                >
                  {t("characterState.mood")}
                </label>
                <Select
                  id={`${id}-mood`}
                  name="mood"
                  className="w-full"
                  value={draft.mood}
                  onChange={(event) => {
                    const mood = event.target.value as Mood;
                    setEditor((current) => ({
                      ...current,
                      draft: {
                        ...current.draft,
                        mood,
                        intensity:
                          mood === "NEUTRAL"
                            ? "0"
                            : Number.isInteger(
                                  Number(current.draft.intensity),
                                ) &&
                                Number(current.draft.intensity) >= 1 &&
                                Number(current.draft.intensity) <= 100
                              ? current.draft.intensity
                              : "1",
                      },
                    }));
                  }}
                >
                  {moods.map((mood) => (
                    <option key={mood} value={mood}>
                      {t(`characterState.moods.${mood}`)}
                    </option>
                  ))}
                </Select>
                <div className="mb-2 mt-5 flex items-center justify-between gap-4">
                  <label
                    className="text-sm font-medium"
                    htmlFor={`${id}-intensity`}
                  >
                    {t("characterState.intensity")}
                  </label>
                  <input
                    id={`${id}-intensity`}
                    name="intensity"
                    type="number"
                    min={neutral ? 0 : 1}
                    max={neutral ? 0 : 100}
                    step={1}
                    required
                    readOnly={neutral}
                    value={draft.intensity}
                    onChange={(event) =>
                      update("intensity", event.target.value)
                    }
                    aria-describedby={`${id}-intensity-help`}
                    className="state-field h-action max-w-24"
                  />
                </div>
                <input
                  type="range"
                  min={neutral ? 0 : 1}
                  max={100}
                  step={1}
                  value={Number(draft.intensity) || (neutral ? 0 : 1)}
                  disabled={neutral}
                  onChange={(event) => update("intensity", event.target.value)}
                  aria-label={t("characterState.intensitySlider")}
                  aria-describedby={`${id}-intensity-help`}
                  className="min-h-11 w-full cursor-pointer accent-brand-primary disabled:cursor-not-allowed disabled:opacity-50"
                />
                <div
                  aria-hidden="true"
                  className="flex justify-between text-xs text-text-secondary"
                >
                  <span>{neutral ? 0 : 1}</span>
                  <span>100</span>
                </div>
                <p
                  id={`${id}-intensity-help`}
                  className="mt-3 text-sm leading-6 text-text-secondary"
                >
                  {t("characterState.intensityHelp")}
                </p>
                <p className="mt-3 flex items-start gap-2 text-sm leading-6 text-text-secondary">
                  <Clock3
                    size={16}
                    className="mt-1 shrink-0"
                    aria-hidden="true"
                  />
                  {t("characterState.decayNote")}
                </p>
              </fieldset>
              <fieldset disabled={disabled} className={`${card} min-w-0`}>
                <legend className="sr-only">
                  {t("characterState.evaluation")}
                </legend>
                <h2 className="mb-5 flex items-center gap-3 text-lg font-semibold text-text-primary">
                  <Sparkles
                    size={20}
                    className="text-brand-soft"
                    aria-hidden="true"
                  />
                  {t("characterState.evaluation")}
                </h2>
                <label
                  className="mb-2 block text-sm font-medium"
                  htmlFor={`${id}-mode`}
                >
                  {t("characterState.mode")}
                </label>
                <Select
                  id={`${id}-mode`}
                  name="mode"
                  className="w-full"
                  value={draft.mode}
                  onChange={(event) =>
                    update("mode", event.target.value as StateMode)
                  }
                >
                  <>
                    {stateModes.map((mode) => (
                      <option key={mode} value={mode}>
                        {t(`characterState.modes.${mode}`)}
                      </option>
                    ))}
                  </>
                </Select>
                <p className="mt-4 text-sm leading-6 text-text-secondary">
                  {t("characterState.costSummary")}
                </p>
                <details className="my-4 text-sm text-text-secondary">
                  <summary className="min-h-11 cursor-pointer py-3 font-medium text-brand-outline-text">
                    {t("characterState.evaluationDetails")}
                  </summary>
                  <p className="pb-3 leading-6">
                    {t("characterState.costHelp")}
                  </p>
                </details>
                <button
                  form={evaluateForm}
                  type="submit"
                  className="secondary-button brand-outline-button min-h-11 gap-2"
                  disabled={evaluationDisabled}
                >
                  <Sparkles size={18} aria-hidden="true" />
                  {t("characterState.evaluate")}
                </button>
                {evaluationNeedsSave && (
                  <p className="mt-3 text-sm leading-6 text-text-secondary">
                    {t("characterState.saveBeforeEvaluation")}
                  </p>
                )}
                {jobs.map((job) => (
                  <p
                    key={job.id}
                    role="status"
                    className="mt-3 text-sm leading-6 text-text-secondary"
                  >
                    {t(`characterState.jobs.${job.status}`)}
                  </p>
                ))}
              </fieldset>
            </Form>
            <section
              aria-labelledby={`${id}-reset-title`}
              className="flex flex-wrap items-center justify-between gap-4 border-t border-border-subtle py-5"
            >
              <div className="min-w-0 flex-1 basis-64">
                <h2
                  id={`${id}-reset-title`}
                  className="text-base font-semibold text-text-primary"
                >
                  {t("characterState.resetSection")}
                </h2>
                <p className="mt-2 text-sm leading-6 text-text-secondary">
                  {t("characterState.resetHelp")}
                </p>
              </div>
              <button
                ref={resetButton}
                type="button"
                className="secondary-button destructive-outline-button min-h-11 gap-2"
                disabled={disabled || !token}
                onClick={() => ask("reset")}
              >
                <RotateCcw size={18} aria-hidden="true" />
                {t("characterState.reset")}
              </button>
            </section>
          </div>
        </div>
      </div>
      <footer className="state-save-bar shrink-0 border-t border-border-subtle bg-card px-4 py-3 sm:px-8">
        <div className="mx-auto flex w-full max-w-[960px] flex-wrap items-center justify-between gap-3">
          <p
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 text-sm text-text-secondary"
          >
            {busy ? (
              <LoaderCircle
                size={16}
                className="shrink-0 motion-safe:animate-spin"
                aria-hidden="true"
              />
            ) : !dirty && !actionError ? (
              <Check
                size={16}
                className="shrink-0 text-brand-soft"
                aria-hidden="true"
              />
            ) : null}
            {t(
              busy
                ? "characterState.loading"
                : actionError
                  ? "characterState.saveError"
                  : dirty
                    ? "characterState.unsaved"
                    : "characterState.saved",
            )}
          </p>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <button
              ref={refreshButton}
              type="button"
              aria-label={t("characterState.refresh")}
              className="secondary-button brand-outline-button min-h-11 flex-1 gap-2 sm:flex-none"
              disabled={disabled}
              onClick={() => (dirty ? ask("refresh") : refresh())}
            >
              <RotateCcw size={18} className="shrink-0" aria-hidden="true" />
              <span className="sm:hidden" aria-hidden="true">
                {t("characterState.refreshShort")}
              </span>
              <span className="hidden sm:inline" aria-hidden="true">
                {t("characterState.refresh")}
              </span>
            </button>
            <button
              form={saveForm}
              type="submit"
              aria-label={t("characterState.save")}
              className="primary-button brand-button min-h-11 flex-1 px-4 py-2 text-sm sm:flex-none"
              disabled={disabled || !dirty || !token}
            >
              <span className="flex items-center justify-center gap-2">
                <Save size={18} className="shrink-0" aria-hidden="true" />
                <span className="sm:hidden" aria-hidden="true">
                  {t("characters.save")}
                </span>
                <span className="hidden sm:inline" aria-hidden="true">
                  {t("characterState.save")}
                </span>
              </span>
            </button>
          </div>
        </div>
      </footer>
      <dialog
        ref={dialog}
        aria-labelledby={`${id}-confirm-title`}
        aria-describedby={`${id}-confirm-description`}
        className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-panel border border-line bg-surface-raised p-6 text-ink shadow-soft backdrop:bg-overlay/50"
        onClose={() =>
          (confirmation === "reset"
            ? resetButton
            : refreshButton
          ).current?.focus()
        }
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key !== "Tab") return;
          const buttons =
            event.currentTarget.querySelectorAll<HTMLButtonElement>(
              "button:not(:disabled)",
            );
          const first = buttons[0],
            last = buttons[buttons.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
      >
        <h2 id={`${id}-confirm-title`} className="text-lg font-semibold">
          {t(
            confirmation === "reset"
              ? "characterState.resetTitle"
              : "characterState.refreshTitle",
          )}
        </h2>
        <p
          id={`${id}-confirm-description`}
          className="my-4 text-sm leading-6 text-muted"
        >
          {t(
            confirmation === "reset"
              ? "characterState.resetHelp"
              : "characterState.refreshHelp",
          )}
        </p>
        {confirmation === "reset" && dirty && (
          <p className="mb-4 text-sm text-muted">
            {t("characterState.resetUnsaved")}
          </p>
        )}
        <ApiFeedback error={actionError} />
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            className="secondary-button min-h-11"
            disabled={busy}
            onClick={() => dialog.current?.close()}
          >
            {t("characters.cancel")}
          </button>
          {confirmation === "reset" ? (
            <Form method="post" onSubmit={guard}>
              <input type="hidden" name="intent" value="reset" />
              {versions}
              <button
                type="submit"
                className="secondary-button destructive-outline-button min-h-11"
                disabled={disabled || !token}
              >
                {t("characterState.confirmReset")}
              </button>
            </Form>
          ) : (
            <button
              type="button"
              className="secondary-button min-h-11"
              disabled={disabled}
              onClick={refresh}
            >
              {t("characterState.confirmRefresh")}
            </button>
          )}
        </div>
      </dialog>
    </section>
  );
}
