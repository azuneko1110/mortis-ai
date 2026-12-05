import type { PortraitAvatar } from "../../portraits/model";
import { memo, useMemo, useSyncExternalStore } from "react";
import { ExpressionRenderer } from "../expression/ExpressionRenderer";
import { displaySegments } from "../expression/presentation";
import { readLegacyMessage } from "../expression/blocks";
import { useTranslation } from "react-i18next";
import type { ChatMessage as Message } from "../types/chat";
import { ChatAvatar } from "./ChatAvatar";
import type { AvatarPreset } from "../../characters/types/character";
import { useChatStyle } from "../style/ChatStyleProvider";
import { StageNameplate } from "./StagePortrait";
import { imageUrl } from "../images";

const subscribe = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

// Memoized: while a reply streams, only the streaming bubble should re-render.
export const ChatMessage = memo(function ChatMessage({
  message,
  targeted,
  avatar,
  portrait,
  characterResponse,
  characterName,
}: {
  message: Message;
  targeted?: boolean;
  avatar?: AvatarPreset | null;
  portrait?: PortraitAvatar;
  characterResponse?: boolean;
  characterName?: string;
}) {
  const { t, i18n } = useTranslation();
  const stage = useChatStyle().style === "VISUAL_NOVEL";
  // SSR and initial hydration agree; subsequent renders preserve local time.
  const hydrated = useSyncExternalStore(
    subscribe,
    clientSnapshot,
    serverSnapshot,
  );
  const isUser = message.role === "user";
  const characterLayout = message.presentation
    ? message.presentation.mode === "character"
    : characterResponse;
  const segments = useMemo(() => {
    if (isUser) return [];
    if (message.presentation)
      return displaySegments(message.content, message.presentation.segments);
    return readLegacyMessage(message.content, !!characterLayout);
  }, [isUser, message.content, message.presentation, characterLayout]);
  const language = i18n.resolvedLanguage ?? "en";
  const time = useMemo(
    () =>
      new Intl.DateTimeFormat(language, {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: hydrated ? undefined : "UTC",
      }).format(new Date(message.createdAt)),
    [language, hydrated, message.createdAt],
  );

  return (
    <li
      data-message-id={message.id}
      data-targeted={targeted || undefined}
      tabIndex={targeted ? -1 : undefined}
      aria-label={targeted ? t("archive.target") : undefined}
      className={`message-row flex min-w-0 items-start gap-2.5 ${isUser ? "justify-end" : "justify-start"}`}
    >
      {!isUser && <ChatAvatar avatar={avatar} portrait={portrait} />}
      <article
        aria-label={t(isUser ? "chat.userMessage" : "chat.assistantMessage")}
        className={`min-w-0 ${stage && !isUser && characterLayout ? "max-w-full" : "max-w-[85%] sm:max-w-[80%]"} ${isUser ? "text-right" : "text-left"}`}
      >
        {stage && !isUser && characterLayout && (
          <StageNameplate name={characterName} />
        )}
        {isUser && message.images && message.images.length > 0 && (
          <ul
            className={`mb-1.5 flex flex-wrap justify-end gap-1.5 ${message.images.length === 1 ? "" : "max-w-80"} ml-auto`}
          >
            {message.images.map((image, index) => (
              <li key={image.id}>
                <a
                  href={imageUrl(message.conversationId, image.id)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t("chat.images.open", { index: index + 1 })}
                  className="block overflow-hidden rounded-field border bg-surface"
                >
                  <img
                    src={imageUrl(message.conversationId, image.id, true)}
                    alt={t("chat.images.sent", { index: index + 1 })}
                    width={image.width}
                    height={image.height}
                    loading="lazy"
                    decoding="async"
                    className={`block h-auto object-cover ${message.images!.length === 1 ? "max-h-72 w-auto max-w-full" : "size-36"}`}
                  />
                </a>
              </li>
            ))}
          </ul>
        )}
        {/* HTML parsing normalizes CR and CRLF in server-rendered text. Restore
            authored line endings when hydrating a message containing CR. */}
        {(!isUser || message.content.trim().length > 0) && (
          <div
            key={
              hydrated && message.content.includes("\r")
                ? "original-line-endings"
                : "message"
            }
            className={
              isUser
                ? "message-bubble rounded-field bg-user-bubble text-message text-user-dialogue"
                : characterLayout
                  ? undefined
                  : "message-bubble bg-assistant-bubble"
            }
          >
            {isUser ? (
              message.content
            ) : (
              <ExpressionRenderer
                segments={segments}
                characterResponse={characterLayout}
              />
            )}
          </div>
        )}
        <div className="mt-1.5 px-1 text-xs text-muted">
          <span className="sr-only">{t("chat.sentAt")} </span>
          <time dateTime={message.createdAt}>{time}</time>
        </div>
      </article>
    </li>
  );
});
