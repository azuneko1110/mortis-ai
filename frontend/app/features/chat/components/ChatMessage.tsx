import type { PortraitAvatar } from "../../portraits/model";
import { useMemo, useSyncExternalStore } from "react";
import { ExpressionRenderer } from "../expression/ExpressionRenderer";
import { parseExpression } from "../expression/parser";
import { useTranslation } from "react-i18next";
import type { ChatMessage as Message } from "../types/chat";
import { ChatAvatar } from "./ChatAvatar";
import type { AvatarPreset } from "../../characters/types/character";

const subscribe = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

export function ChatMessage({
  message,
  targeted,
  avatar,
  portrait,
  characterResponse,
}: {
  message: Message;
  targeted?: boolean;
  avatar?: AvatarPreset | null;
  portrait?: PortraitAvatar;
  characterResponse?: boolean;
}) {
  const { t, i18n } = useTranslation();
  // SSR and initial hydration agree; subsequent renders preserve local time.
  const hydrated = useSyncExternalStore(
    subscribe,
    clientSnapshot,
    serverSnapshot,
  );
  const isUser = message.role === "user";
  const segments = useMemo(
    () => (isUser ? [] : parseExpression(message.content)),
    [isUser, message.content],
  );
  const time = new Intl.DateTimeFormat(i18n.resolvedLanguage ?? "en", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: hydrated ? undefined : "UTC",
  }).format(new Date(message.createdAt));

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
        className={`min-w-0 max-w-[85%] sm:max-w-[80%] ${isUser ? "text-right" : "text-left"}`}
      >
        <div
          className={
            isUser
              ? "message-bubble rounded-field bg-user-bubble text-message text-user-dialogue"
              : characterResponse
                ? undefined
                : "message-bubble bg-assistant-bubble"
          }
        >
          {isUser ? (
            message.content
          ) : (
            <ExpressionRenderer
              segments={segments}
              characterResponse={characterResponse}
              content={message.content}
            />
          )}
        </div>
        <div className="mt-1.5 px-1 text-xs text-muted">
          <span className="sr-only">{t("chat.sentAt")} </span>
          <time dateTime={message.createdAt}>{time}</time>
        </div>
      </article>
    </li>
  );
}
