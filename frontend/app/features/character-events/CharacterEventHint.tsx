import { AuthoredEventContent } from "./CharacterEventViews";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useId } from "react";
import { Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useCharacterEventDiscovery } from "./CharacterEventDiscovery";

/** Outside the transcript and above the composer; no focus movement on discovery. */
export function CharacterEventHint({ busy = false }: { busy?: boolean }) {
  const id = useId();
  const discovery = useCharacterEventDiscovery();
  const { t } = useTranslation();
  const invitation = busy ? null : discovery?.invitation;
  const hint = busy ? null : discovery?.hint;
  const error = busy ? null : discovery?.invitationError;
  return (
    <>
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {invitation ? t("invitations.title") : hint ? t("eventHint.title") : ""}
      </div>
      {invitation && discovery && (
        <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pt-2 sm:px-8">
          <section
            aria-label={t("invitations.title")}
            aria-busy={discovery.invitationBusy}
            className="max-h-[calc(38dvh_-_0.5rem)] overflow-y-auto rounded-panel border border-border-subtle bg-card p-3"
          >
            <p className="mb-2 flex items-center gap-2 text-sm font-medium text-text-primary">
              <Sparkles
                size={18}
                className="text-brand-primary"
                aria-hidden="true"
              />
              {t("invitations.title")}
            </p>
            <AuthoredEventContent content={invitation.content} />
            <ApiFeedback error={error} />
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={discovery.invitationBusy}
                onClick={() => discovery.acceptInvitation(invitation)}
                className="primary-button brand-button min-h-11 px-3 text-sm"
              >
                {t("invitations.accept")}
              </button>
              <button
                type="button"
                disabled={discovery.invitationBusy}
                aria-describedby={`${id}-invitation-postpone`}
                onClick={async (event) => {
                  const keyboard = event.detail === 0;
                  await discovery.dismissInvitation(invitation);
                  if (keyboard && document.activeElement === document.body)
                    document
                      .getElementById("chat-message")
                      ?.focus({ preventScroll: true });
                }}
                className="secondary-button brand-outline-button min-h-11 px-3 text-sm"
              >
                {t("invitations.later")}
              </button>
            </div>
            <p
              id={`${id}-invitation-postpone`}
              className="mt-2 text-xs leading-5 text-text-secondary"
            >
              {t("invitations.postponeHelp")}
            </p>
          </section>
        </div>
      )}
      {!invitation && error && discovery && (
        <div className="mx-auto w-full max-w-3xl shrink-0 px-4 sm:px-8">
          <ApiFeedback error={error} />
          <button
            type="button"
            onClick={discovery.openDialog}
            className="secondary-button brand-outline-button mb-2 min-h-11 px-3 text-sm"
          >
            {t("eventHint.view")}
          </button>
        </div>
      )}
      {hint && discovery && (
        <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pt-2 sm:px-8">
          <section
            aria-label={t("eventHint.title")}
            className="max-h-[calc(30dvh_-_0.5rem)] overflow-y-auto rounded-panel border border-border-subtle bg-card p-3"
          >
            <div className="flex items-start gap-2">
              <Sparkles
                size={18}
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-brand-primary"
              />
              <div className="min-w-0">
                <h2 className="text-sm font-medium text-text-primary">
                  {t("eventHint.title")}
                </h2>
                <p className="mt-1 text-xs leading-5 text-text-secondary">
                  {t("eventHint.description")}
                </p>
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className="primary-button brand-button min-h-11 px-3 text-sm"
                onClick={() => {
                  discovery.openDialog();
                  discovery.dismiss();
                }}
              >
                {t("eventHint.view")}
              </button>
              <button
                type="button"
                className="secondary-button brand-outline-button min-h-11 px-3 text-sm"
                aria-describedby={`${id}-hint-postpone`}
                onClick={(event) => {
                  discovery.dismiss();
                  if (event.detail === 0)
                    document
                      .getElementById("chat-message")
                      ?.focus({ preventScroll: true });
                }}
              >
                {t("eventHint.dismiss")}
              </button>
            </div>
            <p
              id={`${id}-hint-postpone`}
              className="mt-2 text-xs leading-5 text-text-secondary"
            >
              {t("eventHint.postponeHelp")}
            </p>
          </section>
        </div>
      )}
    </>
  );
}
