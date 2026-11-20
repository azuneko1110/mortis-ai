import { useCharacterEventDiscovery } from "./CharacterEventDiscovery";
import {
  localized,
  eventTitle,
  type EventInvitation,
  type Status,
} from "./model";
import { useEffect, useId, useRef, useState } from "react";
import { Check, Ellipsis, LockKeyhole, MessageCircle, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useProgressionRefresh } from "~/features/character-state/useProgressionRefresh";
import { useCharacterEvents } from "./useCharacterEvents";
import {
  CharacterEventList,
  CharacterEventScene,
  CharacterEventResult,
  CurrentRelationship,
} from "./CharacterEventViews";

const entryPriority = [
  "AVAILABLE",
  "IN_PROGRESS",
  "LOCKED",
  "COMPLETED",
] as const satisfies readonly Status[];

export function CharacterEventEntry({
  characterId,
  accountId,
}: {
  characterId: string;
  accountId: string;
}) {
  useProgressionRefresh(characterId);
  const { t } = useTranslation();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null),
    opener = useRef<HTMLButtonElement>(null),
    close = useRef<HTMLButtonElement>(null);
  const {
    events,
    registerDialog,
    setDialogOpen,
    dialogOpen: open,
  } = useCharacterEventDiscovery()!;
  const status = entryPriority.find((candidate) =>
    events.some((event) => event.status === candidate),
  );
  const [invitation, setInvitation] = useState<EventInvitation | undefined>();
  useEffect(
    () =>
      registerDialog((invitation) => {
        setInvitation(invitation);
        setDialogOpen(true);
        dialog.current?.showModal();
        close.current?.focus();
      }),
    [registerDialog, setDialogOpen],
  );
  return (
    <>
      <button
        ref={opener}
        type="button"
        className="icon-button character-event-trigger size-11 rounded-button-md"
        data-event-status={status}
        aria-label={t("characterEvents.entryLabel")}
        title={t("characterEvents.entryLabel")}
        aria-describedby={status ? `${id}-status` : undefined}
        aria-haspopup="dialog"
        aria-controls={id}
        onClick={() => {
          setInvitation(undefined);
          setDialogOpen(true);
          dialog.current?.showModal();
          close.current?.focus();
        }}
      >
        <span aria-hidden="true" className="relative inline-flex">
          <MessageCircle size={24} strokeWidth={1.8} />
          {status && (
            <span className="character-event-badge">
              {status === "AVAILABLE" && "!"}
              {status === "IN_PROGRESS" && (
                <Ellipsis size={12} strokeWidth={3} />
              )}
              {status === "LOCKED" && (
                <LockKeyhole size={10} strokeWidth={2.5} />
              )}
              {status === "COMPLETED" && <Check size={11} strokeWidth={2.5} />}
            </span>
          )}
        </span>
        {status && (
          <span className="sr-only" id={`${id}-status`}>
            {t(`characterEvents.status.${status}`)}
          </span>
        )}
      </button>
      <dialog
        ref={dialog}
        id={id}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
        className="m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_1rem)] max-w-[560px] overflow-y-auto rounded-panel border border-border-subtle bg-surface-raised p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-ink backdrop:bg-overlay/50 sm:w-[calc(100%_-_2rem)] sm:p-6"
        onClose={() => {
          setDialogOpen(false);
          // Native dialog restoration happens before its queued close event.
          // Preserve a deliberate move to the composer or another control.
          const active = document.activeElement;
          if (
            active === document.body ||
            active === opener.current ||
            dialog.current?.contains(active)
          )
            opener.current?.focus();
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key !== "Tab") return;
          const buttons = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              'button:not(:disabled),a[href],[tabindex="0"]',
            ),
          ).filter((element) => element.getClientRects().length);
          const first = buttons[0],
            last = buttons.at(-1);
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
      >
        <header className="mb-6 flex items-start justify-between gap-3">
          <div>
            <h2 id={`${id}-title`} className="text-lg font-semibold">
              {t("characterEvents.title")}
            </h2>
            <p
              id={`${id}-description`}
              className="mt-2 text-sm leading-6 text-text-secondary"
            >
              {t("characterEvents.description")}
            </p>
          </div>
          <button
            ref={close}
            type="button"
            className="icon-button size-11 shrink-0"
            aria-label={t("characterEvents.close")}
            onClick={() => dialog.current?.close()}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        {open && (
          <CharacterEventPanel
            key={`${accountId}:${characterId}`}
            characterId={characterId}
            accountId={accountId}
            invitation={invitation}
          />
        )}
      </dialog>
    </>
  );
}
function CharacterEventPanel({
  characterId,
  accountId,
  invitation,
}: {
  characterId: string;
  accountId: string;
  invitation?: EventInvitation;
}) {
  const { t, i18n } = useTranslation();
  const model = useCharacterEvents(characterId, accountId, invitation);
  const heading = useRef<HTMLHeadingElement>(null);
  const sceneId = model.scene?.event.eventId,
    status = model.scene?.event.status;
  useEffect(() => {
    if (sceneId) heading.current?.focus({ preventScroll: true });
  }, [sceneId, status]);
  return (
    <div aria-busy={model.busy}>
      {model.busy && (
        <p role="status" className="mb-4 text-sm text-text-secondary">
          {t("characterEvents.loading")}
        </p>
      )}
      <ApiFeedback error={model.error} />
      {model.intent && !model.busy && (
        <p role="status" className="my-4 text-sm leading-6 text-text-secondary">
          {t("characterEvents.uncertain")}
        </p>
      )}
      {(model.error || model.intent) && !model.busy && (
        <button
          type="button"
          className="secondary-button brand-outline-button mb-5 min-h-11"
          disabled={model.busy || (!!model.intent && !model.canSubmit)}
          onClick={model.retry}
        >
          {t(
            model.intent
              ? "characterEvents.retryOperation"
              : "characterEvents.refresh",
          )}
        </button>
      )}
      {model.scene ? (
        <>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <h3
              ref={heading}
              tabIndex={-1}
              className="min-w-0 break-words text-base font-semibold outline-none"
            >
              {model.scene.content || model.scene.resolution?.content
                ? localized(
                    (model.scene.content ?? model.scene.resolution?.content)!,
                    i18n.resolvedLanguage ?? "en",
                  ).title
                : eventTitle(model.scene.event, i18n.resolvedLanguage ?? "en")}
            </h3>
            <button
              type="button"
              className="secondary-button brand-outline-button min-h-11"
              disabled={model.busy || !!model.intent}
              onClick={model.back}
            >
              {t("characterEvents.back")}
            </button>
          </div>
          {model.scene.event.status === "IN_PROGRESS" && (
            <CharacterEventScene
              scene={model.scene}
              disabled={model.busy || !!model.intent || !model.canSubmit}
              selected={model.intent?.choiceId}
              onChoose={model.choose}
            />
          )}
          {model.scene.event.status === "COMPLETED" && (
            <CharacterEventResult scene={model.scene} />
          )}
          {["LOCKED", "AVAILABLE"].includes(model.scene.event.status) && (
            <p className="text-sm text-text-secondary">
              {t(`characterEvents.status.${model.scene.event.status}`)}
            </p>
          )}
        </>
      ) : (
        (!model.busy || model.events.length > 0) &&
        (!model.error || model.events.length > 0) && (
          <CharacterEventList
            events={model.events}
            disabled={model.busy || !!model.intent || !model.canSubmit}
            onOpen={model.open}
          />
        )
      )}
      <ApiFeedback error={model.stateError} />
      {model.stateError && (
        <button
          type="button"
          className="secondary-button mt-3 min-h-11"
          disabled={model.busy}
          onClick={model.retry}
        >
          {t("characterEvents.refresh")}
        </button>
      )}
      {model.current && <CurrentRelationship value={model.current} />}
    </div>
  );
}
