import { isId } from "../../lib/api/models.ts";
import { identifier, type EventSummary } from "./model.ts";

export const hintStorageKey = "mortis:event-hints:v1";
export const hintStorageLimit = 128;
export type HintIdentity = [
  owner: string,
  character: string,
  event: string,
  epoch: number,
];
type Storage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};
function valid(value: unknown): value is HintIdentity {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    isId(value[0]) &&
    isId(value[1]) &&
    identifier(value[2]) &&
    Number.isSafeInteger(value[3]) &&
    value[3] >= 0
  );
}
export function hintIdentity(
  owner: string,
  character: string,
  event: Pick<EventSummary, "eventId" | "epoch">,
): HintIdentity {
  const value: HintIdentity = [owner, character, event.eventId, event.epoch];
  if (!valid(value)) throw new Error("Invalid event hint identity");
  return value;
}
const equal = (a: HintIdentity, b: HintIdentity) =>
  a.every((value, index) => value === b[index]);
/** Metadata only. A bounded in-memory fallback remains usable when storage is blocked. */
export function createHintSuppression(storage?: Storage) {
  let memory: HintIdentity[] = [];
  function read() {
    try {
      const raw = storage?.getItem(hintStorageKey);
      if (raw && raw.length <= 32768) {
        const value: unknown = JSON.parse(raw);
        if (Array.isArray(value))
          for (const item of value.slice(-hintStorageLimit))
            if (valid(item) && !memory.some((other) => equal(item, other)))
              memory.push(item);
      }
    } catch {
      /* Unavailable/malformed storage is not a chat error. */
    }
    memory = memory.slice(-hintStorageLimit);
  }
  return {
    has(identity: HintIdentity) {
      read();
      return memory.some((item) => equal(item, identity));
    },
    remember(identities: HintIdentity[]) {
      read();
      for (const identity of identities) {
        if (!valid(identity)) throw new Error("Invalid event hint identity");
        memory = memory.filter((item) => !equal(item, identity));
        memory.push(identity);
      }
      memory = memory.slice(-hintStorageLimit);
      try {
        storage?.setItem(hintStorageKey, JSON.stringify(memory));
      } catch {
        /* Memory fallback only. */
      }
    },
  };
}
export function availableEvents(events: EventSummary[]) {
  return events.filter(
    (event) => event.status === "AVAILABLE" && event.available,
  );
}
