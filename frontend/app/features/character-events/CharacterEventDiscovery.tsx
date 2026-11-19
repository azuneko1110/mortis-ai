import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouteLoaderData } from "react-router";
import type { loader } from "~/routes/home";
import { useConversations } from "~/features/conversations/ConversationProvider";
import { useCharacters } from "~/features/characters/CharacterProvider";
import { useProtectedSession } from "~/lib/auth/ProtectedSession";
import { resourceFetch } from "~/lib/auth/response.client";
import type { UiError } from "~/lib/api/types";
import {
  confirmedCharacterState,
  type ConfirmedState,
} from "../character-state/progressionRefresh";
import { stateView } from "../character-state/model";
import { object, summaries, type EventSummary } from "./model";
import { createSummaryReader } from "./summaryReader";
import {
  availableEvents,
  createHintSuppression,
  hintIdentity,
} from "./hintSuppression";

export class EventCatalogError extends Error {
  constructor(readonly ui: UiError) {
    super(ui.kind);
  }
}
interface Discovery {
  characterId: string;
  accountId: string;
  events: EventSummary[];
  hint: EventSummary | null;
  dismiss: () => void;
  read: (signal?: AbortSignal) => Promise<EventSummary[]>;
  dialogOpen: boolean;
  setDialogOpen: (open: boolean) => void;
  openDialog: () => void;
  registerDialog: (open: () => void) => () => void;
}
const Context = createContext<Discovery | null>(null);
export const useCharacterEventDiscovery = () => useContext(Context);

export function CharacterEventDiscovery({
  accountId,
  children,
}: {
  accountId: string;
  children: ReactNode;
}) {
  const history = useRouteLoaderData<typeof loader>("routes/home");
  const conversations = useConversations(),
    characters = useCharacters();
  const characterId =
    !history?.error && history?.conversationId
      ? conversations.conversations.find(
          (item) => item.id === history.conversationId,
        )?.characterId
      : null;
  const [suppression] = useState(() => {
    try {
      return createHintSuppression(
        typeof window === "undefined" ? undefined : window.localStorage,
      );
    } catch {
      return createHintSuppression();
    }
  });
  const activeCharacterId =
    characterId && characters.getCharacter(characterId) ? characterId : null;
  const scope = useProtectedSession()?.signal;
  const character = activeCharacterId;
  const active = useRef({ character, scope });
  useLayoutEffect(() => {
    active.current = { character, scope };
  }, [character, scope]);
  const [catalog, setCatalog] = useState<{
    scope?: AbortSignal;
    character: string | null;
    events: EventSummary[];
    confirmed: boolean;
  }>({ scope, character, events: [], confirmed: false });
  const [offered, setOffered] = useState<{
    character: string;
    scope?: AbortSignal;
    event: EventSummary;
  } | null>(null);
  const [dialog, setDialog] = useState<{
    character: string | null;
    scope?: AbortSignal;
    open: boolean;
  } | null>(null);
  const hint =
    offered?.character === character && offered.scope === scope
      ? offered.event
      : null;
  const dialogOpen =
    dialog?.character === character && dialog.scope === scope && dialog.open;
  const dialogRef = useRef(dialog);
  const setDialogOpen = useCallback(
    (open: boolean) => {
      if (
        active.current.character === character &&
        active.current.scope === scope
      ) {
        dialogRef.current = { character, scope, open };
        setDialog({ character, scope, open });
        if (open) setOffered(null);
      }
    },
    [character, scope],
  );
  const openDialogRef = useRef<(() => void) | null>(null);
  const registerDialog = useCallback((handler: () => void) => {
    openDialogRef.current = handler;
    return () => {
      if (openDialogRef.current === handler) openDialogRef.current = null;
    };
  }, []);
  const openDialog = useCallback(() => openDialogRef.current?.(), []);
  const reader = useMemo(
    () =>
      createSummaryReader({
        scope,
        fetch: async (signal) => {
          if (!character) throw new DOMException("Aborted", "AbortError");
          let response: Response;
          try {
            response = await resourceFetch(
              `/resources/character-events/${encodeURIComponent(character)}`,
              { signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) },
            );
          } catch {
            throw new EventCatalogError({ kind: "network" });
          }
          const value: unknown = await response.json();
          if (!response.ok || !object(value) || value.error) {
            const ui =
              object(value) &&
              object(value.error) &&
              typeof value.error.kind === "string"
                ? (value.error as unknown as UiError)
                : { kind: "unexpected" as const };
            throw new EventCatalogError(ui);
          }
          return summaries(value.events);
        },
        publish: (events) =>
          setCatalog({ scope, character, events, confirmed: true }),
        failed: () => {
          setCatalog((current) => ({
            ...current,
            scope,
            character,
            confirmed: false,
          }));
          setOffered((current) =>
            current?.character === character && current.scope === scope
              ? null
              : current,
          );
        },
      }),
    [character, scope],
  );
  const refresh = useCallback(
    async (invalidate = false) => {
      const events = await reader.read(invalidate);
      if (
        !character ||
        active.current.character !== character ||
        active.current.scope !== scope ||
        scope?.aborted
      )
        return events;
      const available = availableEvents(events);
      const viewing =
        dialogRef.current?.character === character &&
        dialogRef.current.scope === scope &&
        dialogRef.current.open;
      const next = viewing
        ? undefined
        : available.find(
            (event) =>
              !suppression.has(hintIdentity(accountId, character, event)),
          );
      if (viewing || next)
        suppression.remember(
          available.map((event) => hintIdentity(accountId, character, event)),
        );
      setOffered((current) =>
        viewing
          ? null
          : current?.character === character &&
              current.scope === scope &&
              available.some(
                (event) =>
                  event.eventId === current.event.eventId &&
                  event.epoch === current.event.epoch,
              )
            ? current
            : next
              ? { character, scope, event: next }
              : null,
      );
      return events;
    },
    [reader, accountId, character, scope, suppression],
  );
  useEffect(() => {
    if (!character) return;
    void refresh().catch(() => {
      /* Discovery is quiet; the dialog retains explicit retry. */
    });
    const listener = (event: Event) => {
      const value = (event as CustomEvent<ConfirmedState>).detail;
      if (
        !value ||
        value.scope !== scope ||
        scope?.aborted ||
        value.state?.characterId !== character
      )
        return;
      try {
        stateView(value.state);
      } catch {
        return;
      }
      void refresh(true).catch(() => {});
    };
    window.addEventListener(confirmedCharacterState, listener);
    return () => {
      window.removeEventListener(confirmedCharacterState, listener);
      reader.dispose();
    };
  }, [refresh, reader, character, scope]);
  const confirmed =
    catalog.character === character &&
    catalog.scope === scope &&
    catalog.confirmed &&
    !scope?.aborted;
  const events =
    catalog.character === character && catalog.scope === scope
      ? catalog.events
      : [];
  async function read(signal?: AbortSignal) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const value = await refresh();
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return value;
  }
  return (
    <Context
      value={
        character
          ? {
              accountId,
              characterId: character,
              events,
              hint: confirmed && !dialogOpen ? hint : null,
              dismiss: () => setOffered(null),
              read,
              dialogOpen,
              setDialogOpen,
              openDialog,
              registerDialog,
            }
          : null
      }
    >
      {children}
    </Context>
  );
}
