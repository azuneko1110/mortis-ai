import { useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Heart,
  ImagePlus,
  LoaderCircle,
  Square,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useImageAttachments } from "../hooks/useImageAttachments";
import { acceptedImageTypes, maxImagesPerMessage } from "../images";

interface ChatInputProps {
  conversationId: string;
  characterName?: string;
  isResponding: boolean;
  loading: boolean;
  onStop: () => void;
  canStop: boolean;
  cancelling: boolean;
  onSend: (
    content: string,
    confession?: boolean,
    imageIds?: readonly string[],
  ) => Promise<boolean>;
  /** False hides image attachments, e.g. while the backend has them turned off. */
  imagesEnabled: boolean;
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
  imagesEnabled,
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
  const images = useImageAttachments(conversationId);
  const fileInput = useRef<HTMLInputElement>(null);
  const withImages = images.attachments.length > 0;
  const canSend =
    (Boolean(value.trim()) || images.ready.length > 0) &&
    !images.uploading &&
    !((confessMode || !imagesEnabled) && withImages) &&
    !isResponding &&
    !saving &&
    !loading &&
    !showStop;
  const imageError =
    !imagesEnabled && withImages
      ? t("api.imagesDisabled")
      : confessMode && withImages
        ? t("chat.images.confession")
        : images.error === "limit"
          ? t("chat.images.limit", { count: maxImagesPerMessage })
          : images.error === "type"
            ? t("chat.images.type")
            : images.error === "size"
              ? t("chat.images.size")
              : images.error === "imagesDisabled"
                ? t("api.imagesDisabled")
                : images.error
                  ? t("chat.images.failed")
                  : null;

  useLayoutEffect(() => {
    const element = textarea.current;
    if (!element) return;
    const resize = () => {
      element.style.height = "0px";
      // Chromium counts a wrapped placeholder in scrollHeight; an empty field
      // stays one line and the placeholder is truncated instead.
      element.style.height = element.value
        ? `${Math.min(160, Math.max(24, element.scrollHeight))}px`
        : "24px";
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
    const sent = images.ready;
    try {
      if (await onSend(value, confessMode, sent)) {
        if (confessMode) setConfessing(null);
        images.clear(conversationId, sent);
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
      onDragOver={
        imagesEnabled
          ? (event) => {
              if (event.dataTransfer.types.includes("Files"))
                event.preventDefault();
            }
          : undefined
      }
      onDrop={
        imagesEnabled
          ? (event) => {
              const files = [...event.dataTransfer.files].filter((file) =>
                file.type.startsWith("image/"),
              );
              if (files.length === 0) return;
              event.preventDefault();
              images.add(files);
            }
          : undefined
      }
      className="relative mx-auto w-full max-w-3xl shrink-0 px-4 pb-[calc(1rem_+_env(safe-area-inset-bottom))] pt-2 sm:px-8 sm:pb-6"
    >
      {confessMode && (
        <p
          id="chat-confession-hint"
          className="mb-2 px-1 text-sm text-text-secondary"
        >
          {t("chat.confession.hint", { name: characterName ?? "" })}
        </p>
      )}
      {imageError && (
        <p
          id="chat-image-error"
          role="alert"
          className="mb-2 px-1 text-sm text-danger"
        >
          {imageError}
        </p>
      )}
      {withImages && (
        <ul
          aria-label={t("chat.images.attached")}
          className="mb-2 flex flex-wrap gap-2 px-1"
        >
          {images.attachments.map((item, index) => (
            <li
              key={item.key}
              className="relative size-16 overflow-hidden rounded-lg border bg-surface"
            >
              <img
                src={item.preview}
                alt=""
                className={`size-full object-cover ${item.image ? "" : "opacity-50"}`}
              />
              {!item.image && (
                <span className="absolute inset-0 flex items-center justify-center">
                  <LoaderCircle
                    size={18}
                    className="animate-spin text-ink"
                    aria-label={t("chat.images.uploading")}
                  />
                </span>
              )}
              <button
                type="button"
                onClick={() => images.remove(item.key)}
                aria-label={t("chat.images.remove", { index: index + 1 })}
                className="absolute right-0.5 top-0.5 flex size-5 items-center justify-center rounded-round bg-surface-raised/90 text-ink hover:bg-active"
              >
                <X size={12} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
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
            className={`relative flex size-9 shrink-0 items-center justify-center rounded-round before:absolute before:-inset-1 before:content-[''] hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 ${confessMode ? "bg-active text-brand-primary" : "text-muted"}`}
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
          onPaste={
            imagesEnabled
              ? (event) => {
                  const files = [...event.clipboardData.files].filter((file) =>
                    file.type.startsWith("image/"),
                  );
                  if (files.length === 0) return;
                  event.preventDefault();
                  images.add(files);
                }
              : undefined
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
          aria-describedby={
            [
              confessMode ? "chat-confession-hint" : "",
              imageError ? "chat-image-error" : "",
            ]
              .filter(Boolean)
              .join(" ") || undefined
          }
          placeholder={
            confessMode
              ? t("chat.confession.placeholder", { name: characterName ?? "" })
              : characterName
                ? t("chat.characterPlaceholder", { name: characterName })
                : t("chat.placeholder")
          }
          className="my-1.5 block max-h-40 min-h-6 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-1 py-0 text-base leading-6 text-ink placeholder:truncate placeholder:text-muted"
        />
        {imagesEnabled && (
          <>
            <input
              ref={fileInput}
              type="file"
              accept={acceptedImageTypes.join(",")}
              multiple
              hidden
              data-testid="chat-image-input"
              onChange={(event) => {
                images.add(event.target.files ?? []);
                event.target.value = "";
              }}
            />
            <button
              type="button"
              disabled={images.full || confessMode || saving || loading}
              onClick={() => fileInput.current?.click()}
              aria-label={t("chat.images.attach")}
              title={t("chat.images.attach")}
              className="relative flex size-9 shrink-0 items-center justify-center rounded-round before:absolute before:-inset-1 before:content-[''] text-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ImagePlus size={18} aria-hidden="true" />
            </button>
          </>
        )}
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
