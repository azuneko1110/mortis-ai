import { useLayoutEffect, useRef, useState } from "react";
import { ArrowUp } from "lucide-react";
import { useTranslation } from "react-i18next";

interface ChatInputProps {
  conversationId: string | null;
  isResponding: boolean;
  loading: boolean;
  onStop: () => void;
  canStop: boolean;
  onSend: (content: string) => Promise<boolean>;
}

export function ChatInput({
  conversationId,
  isResponding,
  loading,
  onSend,
  onStop,
  canStop,
}: ChatInputProps) {
  const { t } = useTranslation();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const key = conversationId ?? "welcome";
  const value = drafts[key] ?? "";
  const textarea = useRef<HTMLTextAreaElement>(null);
  const submitting = useRef(false);
  const [saving, setSaving] = useState(false);
  const canSend = Boolean(value.trim()) && !isResponding && !saving && !loading;

  useLayoutEffect(() => {
    const element = textarea.current;
    if (!element) return;
    const resize = () => {
      element.style.height = "0px";
      element.style.height = `${Math.min(160, Math.max(48, element.scrollHeight))}px`;
    };
    resize();
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      resize();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [value]);

  async function submit() {
    if (!canSend || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    try {
      if (await onSend(value)) {
        setDrafts((current) =>
          current[key] === value ? { ...current, [key]: "" } : current,
        );
        if (textarea.current?.form?.contains(document.activeElement))
          textarea.current.focus();
      }
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      aria-label={t("chat.composer")}
      className="relative mx-auto w-full max-w-3xl shrink-0 px-4 pb-4 pt-2 sm:px-8 sm:pb-6"
    >
      <div className="rounded-panel border border-input-line bg-surface-raised p-3 shadow-soft focus-within:border-focus focus-within:ring-2 focus-within:ring-focus/20 motion-safe:transition-colors sm:p-4">
        <label htmlFor="chat-message" className="sr-only">
          {t("chat.label")}
        </label>
        <textarea
          ref={textarea}
          id="chat-message"
          value={value}
          onChange={(event) =>
            setDrafts({ ...drafts, [key]: event.target.value })
          }
          onKeyDown={(event) => {
            if (
              event.key !== "Enter" ||
              event.shiftKey ||
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229
            )
              return;
            event.preventDefault();
            if (!event.repeat) submit();
          }}
          maxLength={16000}
          readOnly={saving || loading}
          rows={1}
          aria-describedby="chat-input-hint"
          placeholder={t("chat.placeholder")}
          className="block max-h-40 min-h-12 w-full resize-none overflow-y-auto bg-transparent px-1 py-1 text-sm leading-6 text-ink outline-none placeholder:text-muted"
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <p
            id="chat-input-hint"
            className="text-[10px] leading-4 text-muted sm:text-xs"
          >
            {t(isResponding ? "chat.waitHint" : "chat.inputHint")}
          </p>
          {canStop && (
            <button
              type="button"
              onClick={onStop}
              className="secondary-button text-xs"
            >
              {t("chat.stop")}
            </button>
          )}
          <button
            type="submit"
            disabled={!canSend}
            aria-label={t("chat.send")}
            className="primary-button flex size-10 shrink-0 items-center justify-center disabled:border-line disabled:bg-surface disabled:text-muted"
          >
            <ArrowUp size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
      <p className="mt-2 text-center text-[10px] leading-5 text-muted sm:text-xs">
        {t("chat.mockStatus")}
      </p>
    </form>
  );
}
