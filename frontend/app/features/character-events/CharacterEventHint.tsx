import { Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useCharacterEventDiscovery } from "./CharacterEventDiscovery";

/** Outside the transcript and above the composer; no focus movement on discovery. */
export function CharacterEventHint() {
  const discovery = useCharacterEventDiscovery();
  const { t } = useTranslation();
  const hint = discovery?.hint;
  return (
    <>
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {hint ? t("eventHint.title") : ""}
      </div>
      {hint && discovery && (
        <div className="mx-auto max-h-[30dvh] w-full max-w-3xl shrink-0 overflow-y-auto px-4 pt-2 sm:px-8">
          <section
            aria-label={t("eventHint.title")}
            className="rounded-panel border border-border-subtle bg-card p-3"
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
          </section>
        </div>
      )}
    </>
  );
}
