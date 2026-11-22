import { useId } from "react";
import { LoaderCircle, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

export function InterruptedReplyNotice({
  canRetry,
  busy,
  onRetry,
}: {
  canRetry: boolean;
  busy: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const descriptionId = useId();
  return (
    <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-1 pt-3 sm:px-8">
      <section
        aria-labelledby={titleId}
        className="interrupted-reply-card min-w-0 rounded-card border p-4 sm:p-5"
      >
        <div className="flex items-start gap-3">
          <span className="interrupted-reply-icon flex size-9 shrink-0 items-center justify-center rounded-field text-brand-primary">
            <TriangleAlert size={18} strokeWidth={1.8} aria-hidden="true" />
          </span>
          <div role="status" aria-atomic="true" className="min-w-0 flex-1">
            <h2
              id={titleId}
              className="text-base font-semibold leading-6 text-text-primary"
            >
              {t("chat.interruption.title")}
            </h2>
            <p
              id={descriptionId}
              className="mt-1 text-sm leading-6 text-text-secondary [overflow-wrap:anywhere]"
            >
              {t("chat.interruption.description")}
            </p>
          </div>
        </div>
        {canRetry && (
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              onClick={onRetry}
              disabled={busy}
              aria-busy={busy || undefined}
              aria-describedby={descriptionId}
              className="interrupted-reply-retry inline-flex min-h-action-compact max-w-full items-center justify-center gap-2 rounded-round bg-brand-primary px-6 py-2.5 text-sm font-semibold text-on-brand hover:bg-brand-hover active:bg-brand-active disabled:cursor-not-allowed disabled:bg-brand-disabled disabled:text-on-brand-disabled motion-safe:transition-colors"
            >
              {busy && (
                <LoaderCircle
                  size={16}
                  aria-hidden="true"
                  className="motion-safe:animate-spin"
                />
              )}
              {t("chat.retryResponse")}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
