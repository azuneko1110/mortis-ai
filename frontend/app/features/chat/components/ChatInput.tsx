import { useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, Heart, Square } from "lucide-react";
import { useTranslation } from "react-i18next";

interface ChatInputProps {
  conversationId: string;
  characterName?: string;
  isResponding: boolean;
  loading: boolean;
  onStop: () => void;
  canStop: boolean;
  cancelling: boolean;
  onSend: (content: string, confession?: boolean) => Promise<boolean>;
  /** Romance confession offer for this chat's character; "hidden" shows nothing. */
  confession?: "hidden" | "cooldown" | "ready";
  confessionAvailableAt?: string | null;
}

export function ChatInput({
  conversationId,
  characterName,
  isResponding,
  loading,
  onSend,
  onStop,
  canStop,
  cancelling,
  confession = "hidden",
  confessionAvailableAt = null,
}: ChatInputProps) {
  const { t, i18n } = useTranslation();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // Confession mode is per conversation and only while the offer is ready.
  const [confessing, setConfessing] = useState<string | null>(null);
  const confessMode = confession === "ready" && confessing === conversationId;
  const cooldownEnds = confessionAvailableAt
    ? new Date(confessionAvailableAt).toLocaleString(i18n.language, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "";
  const value = drafts[conversationId] ?? "";
  const textarea = useRef<HTMLTextAreaElement>(null);
  const submitting = useRef(false);
  const [saving, setSaving] = useState(false);
  const showStop = canStop || cancelling;
  const canSend =
    Boolean(value.trim()) && !isResponding && !saving && !loading && !showStop;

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
      if (await onSend(value, confessMode)) {
        if (confessMode) setConfessing(null);
        setDrafts((current) =>
          current[conversationId] === value
            ? { ...current, [conversationId]: "" }
            : current,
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
      {confessMode && (
        <p
          id="chat-confession-hint"
          className="mb-2 px-1 text-sm text-text-secondary"
        >
          {t("chat.confession.hint", { name: characterName ?? "" })}
        </p>
      )}
      <div className="chat-composer flex items-end gap-2 rounded-composer border bg-surface-raised p-2.5">
        {confession !== "hidden" && (
          <button
            type="button"
            aria-pressed={confessMode}
            disabled={confession === "cooldown" || saving || loading}
            onClick={() => setConfessing(confessMode ? null : conversationId)}
            aria-label={t(
              confession === "cooldown"
                ? "chat.confession.cooldown"
                : "chat.confession.toggle",
              { time: cooldownEnds },
            )}
            title={
              confession === "cooldown"
                ? t("chat.confession.cooldown", { time: cooldownEnds })
                : undefined
            }
            className={`flex size-9 shrink-0 items-center justify-center rounded-round hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 ${confessMode ? "bg-active text-brand-primary" : "text-muted"}`}
          >
            <Heart
              size={18}
              fill={confessMode ? "currentColor" : "none"}
              aria-hidden="true"
            />
          </button>
        )}
        <label htmlFor="chat-message" className="sr-only">
          {t("chat.label")}
        </label>
        <textarea
          ref={textarea}
          id="chat-message"
          value={value}
          onChange={(event) =>
            setDrafts({ ...drafts, [conversationId]: event.target.value })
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
          aria-describedby={confessMode ? "chat-confession-hint" : undefined}
          placeholder={
            confessMode
              ? t("chat.confession.placeholder", { name: characterName ?? "" })
              : characterName
                ? t("chat.characterPlaceholder", { name: characterName })
                : t("chat.placeholder")
          }
          className="my-1.5 block max-h-40 min-h-6 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-1 py-0 text-base leading-6 text-ink placeholder:text-muted"
        />
        <button
          type={showStop ? "button" : "submit"}
          disabled={showStop ? cancelling : !canSend}
          aria-label={t(
            showStop
              ? "chat.stop"
              : confessMode
                ? "chat.confession.send"
                : "chat.send",
          )}
          aria-busy={cancelling || undefined}
          onClick={
            showStop
              ? (event) => {
                  event.preventDefault();
                  if (canStop && !cancelling) onStop();
                }
              : undefined
          }
          className="chat-send"
        >
          {showStop ? (
            <Square size={14} fill="currentColor" aria-hidden="true" />
          ) : (
            <ArrowUp size={18} aria-hidden="true" />
          )}
        </button>
      </div>
    </form>
  );
}
