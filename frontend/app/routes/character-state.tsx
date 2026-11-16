import { CsrfForm as Form } from "~/lib/auth/CsrfForm";
import { featureRoute } from "~/lib/auth/feature.server";
import { protectedLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { Select } from "~/components/common/Select";
import { Link, redirect, useNavigation } from "react-router";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, safeError } from "~/lib/api/client.server";
import { charactersApi } from "~/lib/api/characters.server";
import { stateApi } from "~/lib/api/character-state.server";
import { isId } from "~/lib/api/models";
import {
  stages,
  moods,
  stateModes,
  type Stage,
  type Mood,
  type StateMode,
  type Versions,
} from "~/features/character-state/model";
import { CharacterPage } from "~/features/characters/components/CharacterPage";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import type { Route } from "./+types/character-state";
export async function loader({ params, request }: Route.LoaderArgs) {
  return protectedLoader(request, async (client) => {
    try {
      if (!isId(params.characterId)) throw new ApiError("notFound", 404);
      const [character, state, jobs] = await Promise.all([
        charactersApi.get(params.characterId, request.signal, client),
        stateApi.get(params.characterId, request.signal, client),
        stateApi.jobs(params.characterId, request.signal, client),
      ]);
      return {
        character,
        state,
        jobs,
        requestId: crypto.randomUUID(),
        error: null,
      };
    } catch (error) {
      return {
        character: null,
        state: null,
        jobs: [],
        requestId: crypto.randomUUID(),
        error: safeError(error),
      };
    }
  });
}
export async function action({ params, request }: Route.ActionArgs) {
  return featureRoute(
    request,
    async (client, csrf) => {
      if (!isId(params.characterId)) throw new ApiError("validation", 400);
      const reader = request.body?.getReader();
      if (!reader) throw new ApiError("validation", 400);
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.length;
          if (length > 4096) {
            await reader.cancel();
            throw new ApiError("validation", 413);
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      const form = new URLSearchParams(new TextDecoder().decode(bytes));
      csrf(form.get("_csrf"));
      const intent = form.get("intent");
      const integer = (name: string, max = Number.MAX_SAFE_INTEGER) => {
        const raw = form.get(name);
        if (raw === null || !/^\d+$/.test(raw))
          throw new ApiError("validation", 400);
        const value = Number(raw);
        if (!Number.isSafeInteger(value) || value > max)
          throw new ApiError("validation", 400);
        return value;
      };
      if (intent === "evaluate") {
        const id = form.get("requestId");
        if (!isId(id)) throw new ApiError("validation", 400);
        await stateApi.evaluate(params.characterId, id, request.signal, client);
      } else {
        const versions: Versions = {
          relationshipVersion: integer("relationshipVersion"),
          emotionVersion: integer("emotionVersion"),
          settingsVersion: integer("settingsVersion"),
        };
        if (intent === "reset")
          await stateApi.reset(
            params.characterId,
            versions,
            request.signal,
            client,
          );
        else if (intent === "save") {
          const stage = form.get("stage") as Stage,
            mood = form.get("mood") as Mood,
            mode = form.get("mode") as StateMode;
          if (
            !stages.includes(stage) ||
            !moods.includes(mood) ||
            !stateModes.includes(mode)
          )
            throw new ApiError("validation", 400);
          await stateApi.save(
            params.characterId,
            {
              ...versions,
              familiarity: integer("familiarity", 100),
              trust: integer("trust", 100),
              stage,
              mood,
              intensity: integer("intensity", 100),
              mode,
            },
            request.signal,
            client,
          );
        } else throw new ApiError("validation", 400);
      }
      return redirect(`/characters/${params.characterId}/state`);
    },
    (error) => ({ error }),
  );
}
export default function CharacterStatePage({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { t } = useTranslation();
  const busy = useNavigation().state !== "idle";
  const { character, state, jobs, requestId, error } = loaderData;
  const dialog = useRef<HTMLDialogElement>(null),
    resetButton = useRef<HTMLButtonElement>(null);
  const revision = state
    ? `${state.relationship.version}-${state.emotion.version}-${state.settings.version}`
    : "";
  useEffect(() => {
    if (dialog.current?.open) dialog.current.close();
  }, [revision]);
  const versions = state ? (
    <>
      <input
        type="hidden"
        name="relationshipVersion"
        value={state.relationship.version}
      />
      <input
        type="hidden"
        name="emotionVersion"
        value={state.emotion.version}
      />
      <input
        type="hidden"
        name="settingsVersion"
        value={state.settings.version}
      />
    </>
  ) : null;
  return (
    <CharacterPage title={t("characterState.title")}>
      <Link
        to={character ? `/characters/${character.id}` : "/characters"}
        className="text-focus underline"
      >
        {t("characterState.back")}
      </Link>
      <ApiFeedback error={error} retry />
      <ApiFeedback error={actionData?.error} />
      {busy && (
        <p role="status" className="my-3 text-sm">
          {t("characterState.loading")}
        </p>
      )}
      {state && (
        <div className="mt-6 max-w-3xl space-y-6">
          <p className="text-sm text-muted">
            {t("characterState.description")}
          </p>
          <Form
            method="post"
            className="space-y-5 rounded-panel border border-line bg-surface-raised p-5"
            key={`${revision}-${state.emotion.mood}-${state.emotion.intensity}`}
          >
            <input type="hidden" name="intent" value="save" />
            {versions}
            <fieldset className="space-y-3">
              <legend className="mb-3 text-lg font-semibold">
                {t("characterState.relationship")}
              </legend>
              <label className="block" htmlFor="stage">
                {t("characterState.stage")}
              </label>
              <Select
                id="stage"
                name="stage"
                defaultValue={state.relationship.stage}
                className=""
              >
                {stages.map((stage) => (
                  <option key={stage} value={stage}>
                    {t(`characterState.stages.${stage}`)}
                  </option>
                ))}
              </Select>
              {(["familiarity", "trust"] as const).map((field) => (
                <div key={field}>
                  <label className="block mb-2" htmlFor={field}>
                    {t(`characterState.${field}`)}
                  </label>
                  <input
                    id={field}
                    name={field}
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    required
                    defaultValue={state.relationship[field]}
                    className="rounded-control border border-input-line bg-surface p-2"
                  />
                </div>
              ))}
              <p className="text-sm text-muted">
                {t("characterState.stageHelp")}
              </p>
            </fieldset>
            <fieldset className="space-y-3">
              <legend className="mb-3 text-lg font-semibold">
                {t("characterState.emotion")}
              </legend>
              <label className="block" htmlFor="mood">
                {t("characterState.mood")}
              </label>
              <Select
                id="mood"
                name="mood"
                defaultValue={state.emotion.mood}
                className=""
              >
                {moods.map((mood) => (
                  <option key={mood} value={mood}>
                    {t(`characterState.moods.${mood}`)}
                  </option>
                ))}
              </Select>
              <label className="block" htmlFor="intensity">
                {t("characterState.intensity")}
              </label>
              <input
                id="intensity"
                name="intensity"
                type="number"
                min={0}
                max={100}
                step={1}
                required
                defaultValue={state.emotion.intensity}
                className="rounded-control border border-input-line bg-surface p-2"
              />
              <p className="text-sm text-muted">
                {t("characterState.decayHelp")}
              </p>
            </fieldset>
            <fieldset className="space-y-3">
              <legend className="mb-3 text-lg font-semibold">
                {t("characterState.evaluation")}
              </legend>
              <label className="block" htmlFor="evaluation-mode">
                {t("characterState.mode")}
              </label>
              <Select
                id="evaluation-mode"
                name="mode"
                defaultValue={state.settings.mode}
                className=""
              >
                {stateModes.map((mode) => (
                  <option key={mode} value={mode}>
                    {t(`characterState.modes.${mode}`)}
                  </option>
                ))}
              </Select>
              <p className="text-sm text-muted">
                {t("characterState.costHelp")}
              </p>
            </fieldset>
            <button className="primary-button px-4 py-2" disabled={busy}>
              {t("characterState.save")}
            </button>
          </Form>
          <div className="flex flex-wrap gap-3">
            <Form method="post">
              <input type="hidden" name="intent" value="evaluate" />
              <input type="hidden" name="requestId" value={requestId} />
              <button
                className="secondary-button"
                disabled={busy || state.settings.mode !== "LLM_ASSISTED"}
              >
                {t("characterState.evaluate")}
              </button>
            </Form>
            <Form method="get">
              <button className="secondary-button" disabled={busy}>
                {t("characterState.refresh")}
              </button>
            </Form>
            <button
              ref={resetButton}
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => {
                dialog.current?.showModal();
                dialog.current
                  ?.querySelector<HTMLButtonElement>("button")
                  ?.focus();
              }}
            >
              {t("characterState.reset")}
            </button>
          </div>
          {jobs.map((job) => (
            <p key={job.id} role="status" className="text-sm">
              {t(`characterState.jobs.${job.status}`)}
            </p>
          ))}
          <dialog
            ref={dialog}
            aria-labelledby="reset-state-title"
            aria-describedby="reset-state-description"
            className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-panel border border-line bg-surface-raised p-6 text-ink shadow-soft backdrop:bg-overlay/50"
            onClose={() => resetButton.current?.focus()}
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
            <h2 id="reset-state-title" className="text-lg font-semibold">
              {t("characterState.resetTitle")}
            </h2>
            <p id="reset-state-description" className="my-4 text-sm text-muted">
              {t("characterState.resetHelp")}
            </p>
            <ApiFeedback error={actionData?.error} />
            <div className="flex gap-3">
              <button
                type="button"
                className="secondary-button"
                onClick={() => dialog.current?.close()}
              >
                {t("characters.cancel")}
              </button>
              <Form method="post">
                <input type="hidden" name="intent" value="reset" />
                {versions}
                <button className="secondary-button" disabled={busy}>
                  {t("characterState.confirmReset")}
                </button>
              </Form>
            </div>
          </dialog>
        </div>
      )}
    </CharacterPage>
  );
}
