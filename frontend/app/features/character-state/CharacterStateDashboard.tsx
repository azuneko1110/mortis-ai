import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Link, useBeforeUnload, useNavigation, useSubmit } from "react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Info } from "lucide-react";
import { CsrfForm as Form, useCsrf } from "~/lib/auth/CsrfForm";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import type { UiError } from "~/lib/api/types";
import type { Evaluation, Mood, StateView } from "./model";
import { draftOf } from "./dashboard/draft";
import { RelationshipCard } from "./dashboard/RelationshipCard";
import { RomanceCard } from "./dashboard/RomanceCard";
import { EmotionCard } from "./dashboard/EmotionCard";
import { EvaluationCard } from "./dashboard/EvaluationCard";
import { ResetSection } from "./dashboard/ResetSection";
import { StateSaveBar } from "./dashboard/StateSaveBar";
import { StateConfirmDialog } from "./dashboard/StateConfirmDialog";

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
    evaluateForm = `${id}-evaluate`,
    endRomanceForm = `${id}-end-romance`;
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
  function changeMood(mood: Mood) {
    setEditor((current) => ({
      ...current,
      draft: {
        ...current.draft,
        mood,
        intensity:
          mood === "NEUTRAL"
            ? "0"
            : Number.isInteger(Number(current.draft.intensity)) &&
                Number(current.draft.intensity) >= 1 &&
                Number(current.draft.intensity) <= 100
              ? current.draft.intensity
              : "1",
      },
    }));
  }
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
              className="mb-3 inline-flex max-md:hidden min-h-11 items-center gap-2 rounded-button-md text-sm text-muted hover:text-ink"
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
          <Form
            id={endRomanceForm}
            method="post"
            className="contents"
            onSubmit={guard}
          >
            <input type="hidden" name="intent" value="endRomance" />
            {versions}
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
              <RelationshipCard
                id={id}
                disabled={disabled}
                draft={draft}
                baseline={baseline}
                update={update}
              />
              <RomanceCard
                id={id}
                disabled={disabled}
                draft={draft}
                baseline={baseline}
                update={update}
                endRomanceForm={endRomanceForm}
                endDisabled={disabled || !token || dirty}
              />
              <EmotionCard
                id={id}
                disabled={disabled}
                draft={draft}
                update={update}
                onMoodChange={changeMood}
              />
              <EvaluationCard
                id={id}
                disabled={disabled}
                draft={draft}
                update={update}
                evaluateForm={evaluateForm}
                evaluationDisabled={evaluationDisabled}
                evaluationNeedsSave={evaluationNeedsSave}
                jobs={jobs}
              />
            </Form>
            <ResetSection
              id={id}
              disabled={disabled}
              token={token}
              buttonRef={resetButton}
              onReset={() => ask("reset")}
            />
          </div>
        </div>
      </div>
      <StateSaveBar
        busy={busy}
        dirty={dirty}
        disabled={disabled}
        token={token}
        actionError={actionError}
        saveForm={saveForm}
        refreshButtonRef={refreshButton}
        onRefresh={() => (dirty ? ask("refresh") : refresh())}
      />
      <StateConfirmDialog
        id={id}
        dialogRef={dialog}
        confirmation={confirmation}
        dirty={dirty}
        busy={busy}
        disabled={disabled}
        token={token}
        actionError={actionError}
        versions={versions}
        guard={guard}
        onClose={() =>
          (confirmation === "reset"
            ? resetButton
            : refreshButton
          ).current?.focus()
        }
        onConfirmRefresh={refresh}
      />
    </section>
  );
}
