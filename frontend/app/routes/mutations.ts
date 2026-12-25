import { featureRoute } from "~/lib/auth/feature.server";
import { importLegacySnapshot } from "~/lib/api/imports.server";
import { maxImportBytes } from "~/features/legacy-import/snapshot";
import type { Route } from "./+types/mutations";
import { ApiError } from "~/lib/api/client.server";
import { charactersApi } from "~/lib/api/characters.server";
import { publicCharactersApi } from "~/lib/api/public-characters.server";
import { conversationsApi } from "~/lib/api/conversations.server";
import { isId } from "~/lib/api/models";
import type { Mutation } from "~/lib/api/types";

export async function action({ request }: Route.ActionArgs) {
  return featureRoute(
    request,
    async (client, csrf) => {
      // Bound resource-action input before parsing, including chunked requests.
      const reader = request.body?.getReader();
      if (!reader) throw new ApiError("validation", 400);
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > maxImportBytes + 128) {
            await reader.cancel();
            throw new ApiError("validation", 413);
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      let input: Mutation;
      try {
        input = JSON.parse(new TextDecoder().decode(bytes)) as Mutation;
        csrf((input as Mutation & { _csrf?: unknown })?._csrf);
      } catch {
        throw new ApiError("validation", 400);
      }
      if (
        !input ||
        typeof input !== "object" ||
        Array.isArray(input) ||
        typeof input.operation !== "string" ||
        ("id" in input && !isId(input.id))
      )
        throw new ApiError("validation", 400);
      if (
        (input.operation.startsWith("publicCharacter.") ||
          input.operation.endsWith("publish") ||
          input.operation.endsWith(".update") ||
          input.operation.endsWith(".delete") ||
          input.operation.endsWith(".rename")) &&
        (!("id" in input) || !isId(input.id))
      )
        throw new ApiError("validation", 400);
      if (
        (input.operation === "character.create" ||
          input.operation === "character.update") &&
        (!input.input || typeof input.input !== "object")
      )
        throw new ApiError("validation", 400);
      const signal = request.signal;
      let value: unknown;
      switch (input.operation) {
        case "legacy.import":
          value = await importLegacySnapshot(input.snapshot, signal, client);
          break;
        case "character.create":
          value = await charactersApi.create(input.input, signal, client);
          break;
        case "character.update":
          if (
            typeof input.expectedUpdatedAt !== "string" ||
            !Number.isFinite(Date.parse(input.expectedUpdatedAt))
          )
            throw new ApiError("validation", 400);
          value = await charactersApi.update(
            input.id,
            input.input,
            signal,
            client,
            input.expectedUpdatedAt,
          );
          break;
        case "character.reset":
          if (!isId(input.id)) throw new ApiError("validation", 400);
          value = await client.request(
            `/api/v1/characters/${input.id}/reset`,
            (raw) => {
              if (!Array.isArray(raw) || !raw.every(isId))
                throw new ApiError("unexpected", 502);
              return raw;
            },
            { method: "POST", body: input.versions, signal },
          );
          break;
        case "character.delete":
          value = await charactersApi.delete(input.id, signal, client);
          break;
        case "character.publish":
          value = await publicCharactersApi.publish(client, input.id, signal);
          break;
        case "character.unpublish":
          value = await publicCharactersApi.unpublish(client, input.id, signal);
          break;
        case "publicCharacter.copy":
          value = await publicCharactersApi.copy(client, input.id, signal);
          break;
        case "publicCharacter.chat":
          if (typeof input.title !== "string" || !input.title.trim())
            throw new ApiError("validation", 400);
          value = await publicCharactersApi.chat(
            client,
            input.id,
            input.title,
            signal,
          );
          break;
        case "publicCharacter.takeDown":
          value = await publicCharactersApi.takeDown(client, input.id, signal);
          break;
        case "conversation.create":
          value = await conversationsApi.create(
            input.title,
            input.characterId,
            signal,
            client,
          );
          break;
        case "conversation.rename":
          value = await conversationsApi.rename(
            input.id,
            input.title,
            signal,
            client,
          );
          break;
        case "conversation.delete":
          value = await conversationsApi.delete(input.id, signal, client);
          break;
        default:
          throw new ApiError("validation", 400);
      }
      return Response.json({ ok: true, value });
    },
    (error) => ({ ok: false as const, error }),
  );
}
