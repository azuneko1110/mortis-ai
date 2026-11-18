import { useLayoutEffect, useRef, useState } from "react";
import { ArrowUp } from "lucide-react";
import { useTranslation } from "react-i18next";

interface ChatInputProps {
  conversationId: string | null;
  characterName?: string;
  isResponding: boolean;
  loading: boolean;
  onStop: () => void;
  canStop: boolean;
  onSend: (content: string) => Promise<boolean>;
}

export function ChatInput({
  conversationId,
  characterName,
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
      element.style.height = `${Math.min(160, Math.max(24, element.scrollHeight))}px`;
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
      <div className="chat-composer flex items-end gap-2 rounded-[20px] border border-line bg-surface-raised p-2.5 focus-within:border-focus focus-within:ring-1 focus-within:ring-input-line">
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
          placeholder={
            characterName
              ? t("chat.characterPlaceholder", { name: characterName })
              : t("chat.placeholder")
          }
          className="my-1.5 block max-h-40 min-h-6 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-1 py-0 text-base leading-6 text-ink placeholder:text-muted"
        />
        <div className="flex shrink-0 items-center justify-end gap-2">
          {canStop && (
            <button
              type="button"
              onClick={onStop}
              className="secondary-button min-h-9 rounded-full text-xs"
            >
              {t("chat.stop")}
            </button>
          )}
          <button
            type="submit"
            disabled={!canSend}
            aria-label={t("chat.send")}
            className="chat-send"
          >
            <ArrowUp size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
    </form>
  );
}
