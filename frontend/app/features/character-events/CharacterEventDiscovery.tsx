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
import { useCsrf } from "~/lib/auth/CsrfForm";
import { useProtectedSession } from "~/lib/auth/ProtectedSession";
import { resourceFetch } from "~/lib/auth/response.client";
import type { UiError } from "~/lib/api/types";
import {
  confirmedCharacterState,
  type ConfirmedState,
} from "../character-state/progressionRefresh";
import { stateView } from "../character-state/model";
import {
  object,
  summaries,
  invitation as parseInvitation,
  operation,
  type EventInvitation,
  type EventSummary,
} from "./model";
import { eventResponseError } from "./responseError";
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
  invitation: EventInvitation | null;
  invitationBusy: boolean;
  invitationError: UiError | null;
  acceptInvitation: (value: EventInvitation) => void;
  dismissInvitation: (value: EventInvitation) => Promise<void>;
  dismiss: () => void;
  read: (signal?: AbortSignal) => Promise<EventSummary[]>;
  dialogOpen: boolean;
  setDialogOpen: (open: boolean) => void;
  openDialog: () => void;
  registerDialog: (open: (invitation?: EventInvitation) => void) => () => void;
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
  const { token } = useCsrf();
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
    invitation: EventInvitation | null;
    confirmed: boolean;
  }>({ scope, character, events: [], invitation: null, confirmed: false });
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
  const openDialogRef = useRef<((invitation?: EventInvitation) => void) | null>(
    null,
  );
  const registerDialog = useCallback(
    (handler: (invitation?: EventInvitation) => void) => {
      openDialogRef.current = handler;
      return () => {
        if (openDialogRef.current === handler) openDialogRef.current = null;
      };
    },
    [],
  );
  const openDialog = () => {
    setInvitationAction(null);
    openDialogRef.current?.();
  };
  const reader = useMemo(
    () =>
      createSummaryReader<{
        events: EventSummary[];
        invitation: EventInvitation | null;
      }>({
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
          const value: unknown = await response.json().catch(() => null);
          const error = eventResponseError(response.status, value);
          if (error) throw new EventCatalogError(error);
          if (!object(value))
            throw new EventCatalogError({ kind: "unexpected" });
          const invitation = parseInvitation(value.invitation);
          if (
            invitation &&
            (invitation.characterId !== character ||
              invitation.status !== "OFFERED")
          )
            throw new EventCatalogError({ kind: "unexpected" });
          return { events: summaries(value.events), invitation };
        },
        publish: (value) =>
          setCatalog({ scope, character, ...value, confirmed: true }),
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
      const snapshot = await reader.read(invalidate);
      const events = snapshot.events;
      if (
        !character ||
        active.current.character !== character ||
        active.current.scope !== scope ||
        scope?.aborted
      )
        return events;
      const available = availableEvents(events);
      const offeredInvitation = snapshot.invitation;
      if (offeredInvitation)
        suppression.remember([
          hintIdentity(accountId, character, offeredInvitation),
        ]);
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
  const [invitationAction, setInvitationAction] = useState<{
    character: string;
    scope?: AbortSignal;
    id: string;
    busy: boolean;
    error: UiError | null;
  } | null>(null);
  const currentAction =
    invitationAction?.character === character &&
    invitationAction.scope === scope
      ? invitationAction
      : null;
  const invitationLock = useRef(false);
  async function dismissInvitation(value: EventInvitation) {
    if (invitationLock.current || !character || scope?.aborted) return;
    invitationLock.current = true;
    const action = { character, scope, id: value.id };
    setInvitationAction({ ...action, busy: true, error: null });
    let error: UiError | null;
    try {
      let response: Response;
      try {
        response = await resourceFetch(
          `/resources/character-events/${encodeURIComponent(character)}`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-CSRF-TOKEN": token ?? "",
            },
            body: JSON.stringify({
              intent: "dismissInvitation",
              invitationId: value.id,
            }),
            signal: AbortSignal.any([
              AbortSignal.timeout(12000),
              ...(scope ? [scope] : []),
            ]),
          },
        );
      } catch {
        throw new EventCatalogError({ kind: "network" });
      }
      const result: unknown = await response.json().catch(() => null);
      error = eventResponseError(response.status, result);
    } catch (caught) {
      error =
        caught instanceof EventCatalogError
          ? caught.ui
          : { kind: "unexpected" };
    }
    // Reconcile once after either outcome, including uncertain writes. Never retry POST.
    try {
      await refresh(true);
    } catch (caught) {
      error ??=
        caught instanceof EventCatalogError
          ? caught.ui
          : { kind: "unexpected" };
    } finally {
      invitationLock.current = false;
      if (
        !scope?.aborted &&
        active.current.character === character &&
        active.current.scope === scope
      )
        setInvitationAction({ ...action, busy: false, error });
    }
  }
  let incompatible = false;
  try {
    if (character && typeof sessionStorage !== "undefined") {
      const raw = sessionStorage.getItem(
        `mortis:event-operation:v1:${accountId}:${character}`,
      );
      if (raw) {
        operation(JSON.parse(raw));
        incompatible = true;
      }
    }
  } catch {
    /* The dialog retains its existing safe storage/error behavior. */
  }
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
              hint:
                confirmed && !dialogOpen && !catalog.invitation ? hint : null,
              invitation:
                confirmed && !dialogOpen && !incompatible
                  ? catalog.invitation
                  : null,
              invitationBusy:
                currentAction?.id === catalog.invitation?.id &&
                currentAction?.busy === true,
              invitationError:
                !dialogOpen &&
                (!catalog.invitation ||
                  catalog.invitation.id === currentAction?.id)
                  ? (currentAction?.error ?? null)
                  : null,
              acceptInvitation: (value) => {
                openDialogRef.current?.(value);
                setOffered(null);
              },
              dismissInvitation,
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
