import { featureRoute } from "~/lib/auth/feature.server";
import { protectedLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { redirect } from "react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, safeError } from "~/lib/api/client.server";
import { charactersApi } from "~/lib/api/characters.server";
import { stateApi } from "~/lib/api/character-state.server";
import { isId } from "~/lib/api/models";
import {
  stages,
  moods,
  stateModes,
  dispositions,
  type Disposition,
  romanceStyles,
  type RomanceStyle,
  type Stage,
  type Mood,
  type StateMode,
  type Versions,
  type StateView,
} from "~/features/character-state/model";
import { CharacterPage } from "~/features/characters/components/CharacterPage";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { CharacterStateDashboard } from "~/features/character-state/CharacterStateDashboard";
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
      let savedState: StateView | null = null;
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
          savedState = await stateApi.reset(
            params.characterId,
            versions,
            request.signal,
            client,
          );
        else if (intent === "endRomance")
          savedState = await stateApi.endRomance(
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
          const basicValues = form.getAll("basicProgressionEnabled");
          const romanceValues = form.getAll("romanceEnabled");
          const disposition = form.get("romanceDisposition") as Disposition;
          const style = form.get("romanceStyle") as RomanceStyle;
          if (
            basicValues.length !== 1 ||
            !["true", "false"].includes(basicValues[0]) ||
            romanceValues.length !== 1 ||
            !["true", "false"].includes(romanceValues[0]) ||
            !dispositions.includes(disposition) ||
            !romanceStyles.includes(style)
          )
            throw new ApiError("validation", 400);
          savedState = await stateApi.save(
            params.characterId,
            {
              ...versions,
              basicProgressionEnabled: basicValues[0] === "true",
              romanceEnabled: romanceValues[0] === "true",
              romanceDisposition: disposition,
              romanceStyle: style,
              affection: integer("affection", 100),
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
      if (savedState) return { state: savedState, error: null };
      return redirect(`/characters/${params.characterId}/state`);
    },
    (error) => ({ error }),
  );
}
export default function CharacterStatePage({
  loaderData,
  actionData,
  params,
}: Route.ComponentProps) {
  const { t } = useTranslation();
  const [lastLoaded, setLastLoaded] = useState(loaderData);
  if (loaderData.state && loaderData !== lastLoaded) setLastLoaded(loaderData);
  const data = loaderData.state ? loaderData : lastLoaded;
  if (!data.state || data.state.characterId !== params.characterId)
    return (
      <CharacterPage title={t("characterState.title")}>
        <ApiFeedback error={loaderData.error} retry />
      </CharacterPage>
    );
  return (
    <CharacterStateDashboard
      key={data.state.characterId}
      state={data.state}
      jobs={data.jobs}
      requestId={loaderData.requestId}
      loadError={loaderData.error}
      actionError={actionData?.error ?? null}
      savedState={actionData && "state" in actionData ? actionData.state : null}
    />
  );
}
