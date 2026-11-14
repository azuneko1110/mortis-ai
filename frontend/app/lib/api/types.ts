import type { CharacterInput } from "../../features/characters/types/character";

export type ErrorKind =
  | "network"
  | "unavailable"
  | "timeout"
  | "validation"
  | "notFound"
  | "unexpected"
  | "cancelled";
export interface UiError {
  kind: ErrorKind;
  fields?: string[];
}
export type ActionResult<T> =
  { ok: true; value: T } | { ok: false; error: UiError };
export type Mutation =
  | { operation: "character.create"; input: CharacterInput }
  | { operation: "character.update"; id: string; input: CharacterInput }
  | { operation: "character.delete"; id: string }
  | {
      operation: "conversation.create";
      title: string;
      characterId: string | null;
    }
  | { operation: "conversation.rename"; id: string; title: string }
  | { operation: "conversation.delete"; id: string }
  | {
      operation: "message.create";
      id: string;
      content: string;
      role: "user" | "assistant";
    };
