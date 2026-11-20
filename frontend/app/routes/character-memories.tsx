import { useState } from "react";
import { redirect } from "react-router";
import { featureRoute } from "~/lib/auth/feature.server";
import { protectedLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { charactersApi } from "~/lib/api/characters.server";
import { memoriesApi } from "~/lib/api/memories.server";
import { ApiError, safeError } from "~/lib/api/client.server";
import { isId } from "~/lib/api/models";
import {
  categories,
  extractionModes,
  memoryContentLimit,
  type ExtractionMode,
  type Category,
} from "~/features/memories/model";
import { MemoryWorkspace } from "~/features/memories/MemoryWorkspace";
import type { Route } from "./+types/character-memories";

export async function loader({ params, request }: Route.LoaderArgs) {
  return protectedLoader(request, async (client) => {
    try {
      if (!isId(params.characterId)) throw new ApiError("notFound", 404);
      const [character, memories, settings, capabilities] = await Promise.all([
        charactersApi.get(params.characterId, request.signal, client),
        memoriesApi.list(params.characterId, request.signal, client),
        memoriesApi.settings(params.characterId, request.signal, client),
        memoriesApi.capabilities(params.characterId, request.signal, client),
      ]);
      return {
        character,
        memories,
        settings,
        capabilities,
        extractionRequestId: crypto.randomUUID(),
        error: null,
      };
    } catch (error) {
      return {
        character: null,
        memories: [],
        settings: {
          autoExtraction: false,
          extractionMode: "OFF" as ExtractionMode,
        },
        capabilities: null,
        extractionRequestId: crypto.randomUUID(),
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
          if (length > 16000) {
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
      const intent = form.get("intent"),
        id = form.get("memoryId");
      if (intent === "settings") {
        const mode = form.get("extractionMode") as ExtractionMode;
        if (!extractionModes.includes(mode))
          throw new ApiError("validation", 400);
        await memoriesApi.setSettings(
          params.characterId,
          mode,
          request.signal,
          client,
        );
      } else if (intent === "backfill")
        await memoriesApi.backfill(params.characterId, request.signal, client);
      else if (intent === "extract") {
        const requestId = form.get("requestId");
        if (!isId(requestId)) throw new ApiError("validation", 400);
        await memoriesApi.extract(
          params.characterId,
          requestId,
          request.signal,
          client,
        );
      } else if (intent === "delete" && isId(id))
        await memoriesApi.delete(
          params.characterId,
          id,
          request.signal,
          client,
        );
      else if (intent === "save") {
        const category = form.get("category") as Category,
          content = form.get("content")?.trim(),
          provenance = form.get("conversationId") || null;
        if (
          !categories.includes(category) ||
          !content ||
          content.length > memoryContentLimit ||
          (id && !isId(id)) ||
          (provenance && !isId(provenance))
        )
          throw new ApiError("validation", 400);
        await memoriesApi.save(
          params.characterId,
          id || null,
          category,
          content,
          provenance,
          request.signal,
          client,
        );
      } else throw new ApiError("validation", 400);
      return redirect(`/characters/${params.characterId}/memories`);
    },
    (error) => ({ error }),
  );
}
export default function CharacterMemories({
  loaderData,
  actionData,
  params,
}: Route.ComponentProps) {
  const [previous, setPrevious] = useState(loaderData);
  const transientError =
    loaderData.error &&
    ["network", "unavailable", "timeout"].includes(loaderData.error.kind);
  if (!transientError && previous !== loaderData) setPrevious(loaderData);
  // A transient revalidation failure must not unmount an open draft. Only reuse
  // data for this character, and always honor authorization and not-found errors.
  const reuse = previous.character?.id === params.characterId && transientError;
  return (
    <MemoryWorkspace
      key={params.characterId}
      {...(reuse ? previous : loaderData)}
      error={loaderData.error}
      actionError={actionData?.error}
    />
  );
}
