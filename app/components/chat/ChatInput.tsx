import { ArrowUp, LockKeyhole } from "lucide-react";
import { useTranslation } from "react-i18next";

export function ChatInput() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-5 sm:px-8 sm:pb-7">
      <div className="rounded-panel border border-input-line bg-surface-raised p-3 shadow-soft focus-within:border-focus focus-within:ring-2 focus-within:ring-focus/20 motion-safe:transition-colors sm:p-4">
        <label htmlFor="chat-message" className="sr-only">
          {t("chat.label")}
        </label>
        <textarea
          id="chat-message"
          rows={2}
          aria-describedby="chat-input-hint"
          placeholder={t("chat.placeholder")}
          className="block max-h-40 min-h-16 w-full resize-y bg-transparent px-1 py-1 text-sm leading-6 text-ink outline-none placeholder:text-muted"
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <p
            id="chat-input-hint"
            className="flex items-center gap-1.5 text-[10px] leading-4 text-muted sm:text-xs"
          >
            <LockKeyhole size={12} className="shrink-0" aria-hidden="true" />
            {t("chat.inputHint")}
          </p>
          <button
            type="button"
            disabled
            aria-label={t("chat.send")}
            title={t("chat.unavailable")}
            className="primary-button flex size-10 shrink-0 items-center justify-center"
          >
            <ArrowUp size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
      <p className="mt-3 text-center text-[10px] leading-5 text-muted sm:text-xs">
        {t("chat.unavailable")}
      </p>
    </div>
  );
}
