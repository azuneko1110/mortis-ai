import type { Route } from "./+types/mutations";
import { ApiError, safeError } from "~/lib/api/client.server";
import { charactersApi } from "~/lib/api/characters.server";
import { conversationsApi } from "~/lib/api/conversations.server";
import { messagesApi } from "~/lib/api/messages.server";
import { isId } from "~/lib/api/models";
import type { Mutation } from "~/lib/api/types";

export async function action({ request }: Route.ActionArgs) {
  try {
    const input = (await request.json()) as Mutation;
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      typeof input.operation !== "string" ||
      ("id" in input && !isId(input.id))
    )
      throw new ApiError("validation", 400);
    if (
      (input.operation.endsWith(".update") ||
        input.operation.endsWith(".delete") ||
        input.operation.endsWith(".rename") ||
        input.operation === "message.create") &&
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
      case "character.create":
        value = await charactersApi.create(input.input, signal);
        break;
      case "character.update":
        value = await charactersApi.update(input.id, input.input, signal);
        break;
      case "character.delete":
        value = await charactersApi.delete(input.id, signal);
        break;
      case "conversation.create":
        value = await conversationsApi.create(
          input.title,
          input.characterId,
          signal,
        );
        break;
      case "conversation.rename":
        value = await conversationsApi.rename(input.id, input.title, signal);
        break;
      case "conversation.delete":
        value = await conversationsApi.delete(input.id, signal);
        break;
      case "message.create":
        if (!(input.role === "user" || input.role === "assistant"))
          throw new ApiError("validation", 400);
        value = await messagesApi.create(
          input.id,
          input.content,
          input.role,
          signal,
        );
        break;
      default:
        throw new ApiError("validation", 400);
    }
    return Response.json({ ok: true, value });
  } catch (error) {
    return Response.json(
      { ok: false, error: safeError(error) },
      { status: error instanceof ApiError ? error.status : 400 },
    );
  }
}
