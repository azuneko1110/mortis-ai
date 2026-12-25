import type { Versions } from "../../features/character-state/model";
import type { LegacySnapshot } from "../../features/legacy-import/snapshot";
import type { CharacterInput } from "../../features/characters/types/character";

export type ErrorKind =
  | "unauthenticated"
  | "forbidden"
  | "csrfInvalid"
  | "characterConflict"
  | "loreConflict"
  | "summaryConflict"
  | "stateConflict"
  | "importConflict"
  | "imagesDisabled"
  | "galleryFull"
  | "configuration"
  | "authentication"
  | "providerUnavailable"
  | "quotaExceeded"
  | "dailyLimit"
  | "guestLimit"
  | "guestStorageLimit"
  | "modelUnavailable"
  | "permissionDenied"
  | "providerRequest"
  | "rateLimited"
  | "busy"
  | "interrupted"
  | "stale"
  | "outputLimit"
  | "refused"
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
  | { operation: "legacy.import"; snapshot: LegacySnapshot }
  | { operation: "character.create"; input: CharacterInput }
  | {
      operation: "character.update";
      id: string;
      input: CharacterInput;
      expectedUpdatedAt: string;
    }
  | { operation: "character.reset"; id: string; versions: Versions }
  | {
      operation:
        | "character.delete"
        | "character.publish"
        | "character.unpublish"
        | "publicCharacter.copy"
        | "publicCharacter.takeDown";
      id: string;
    }
  | { operation: "publicCharacter.chat"; id: string; title: string }
  | {
      operation: "conversation.create";
      title: string;
      characterId: string | null;
    }
  | { operation: "conversation.rename"; id: string; title: string }
  | { operation: "conversation.delete"; id: string };
