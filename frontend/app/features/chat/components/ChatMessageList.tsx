import type { PortraitAvatar } from "../../portraits/model";
import { ExpressionRenderer } from "../expression/ExpressionRenderer";
import type { DisplaySegment } from "../expression/presentation";
import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { ChatMessage as Message } from "../types/chat";
import { ChatMessage } from "./ChatMessage";
import { ChatAvatar } from "./ChatAvatar";
import { TypingIndicator } from "./TypingIndicator";
import { StageNameplate } from "./StagePortrait";
import { useChatStyle } from "../style/ChatStyleProvider";
import type { AvatarPreset } from "../../characters/types/character";

interface ChatMessageListProps {
  messages: Message[];
  targetMessage?: string | null;
  browsing?: boolean;
  isResponding: boolean;
  streamingText: string;
  streamingCharacter?: boolean;
  streamingSegments: readonly DisplaySegment[];
  characterName?: string;
  avatar?: AvatarPreset | null;
  portrait?: PortraitAvatar;
  characterResponse?: boolean;
}

export function ChatMessageList({
  messages,
  targetMessage,
  browsing,
  isResponding,
  characterName,
  avatar,
  portrait,
  streamingText,
  streamingSegments,
  characterResponse,
  streamingCharacter = characterResponse,
}: ChatMessageListProps) {
  const { t } = useTranslation();
  const stage = useChatStyle().style === "VISUAL_NOVEL";
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(!browsing);
  const jumped = useRef<string | null>(null);
  const lastSubmission = useRef<string | undefined>(undefined);
  const submission = messages
    .filter((message) => message.role === "user")
    .at(-1)?.id;

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    if (
      !browsing &&
      (nearBottom.current || submission !== lastSubmission.current)
    ) {
      element.scrollTop = element.scrollHeight;
      nearBottom.current = true;
    }
    lastSubmission.current = submission;
  }, [messages, isResponding, submission, streamingText, browsing]);

  useLayoutEffect(() => {
    if (!targetMessage) {
      jumped.current = null;
      return;
    }
    if (jumped.current === targetMessage) return;
    const element = viewport.current?.querySelector<HTMLElement>(
      `[data-message-id="${targetMessage}"]`,
    );
    if (element) {
      nearBottom.current = false;
      element.focus({ preventScroll: true });
      element.scrollIntoView({ block: "center" });
      jumped.current = targetMessage;
    }
  }, [targetMessage, messages]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !content.current) return;
    const observer = new ResizeObserver(() => {
      if (nearBottom.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={viewport}
      role="region"
      aria-label={t("chat.history")}
      tabIndex={0}
      onScroll={(event) => {
        const element = event.currentTarget;
        nearBottom.current =
          element.scrollHeight - element.clientHeight - element.scrollTop <= 80;
      }}
      className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-6 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus sm:px-8"
    >
      <div ref={content} className="mx-auto max-w-[48rem] space-y-6">
        <ol
          role="log"
          aria-label={t("chat.messages")}
          aria-relevant="additions"
          className="space-y-6"
        >
          {messages.map((message) => (
            <ChatMessage
              key={message.id}
              message={message}
              targeted={message.id === targetMessage}
              avatar={avatar}
              portrait={portrait}
              characterResponse={characterResponse}
              characterName={characterName}
            />
          ))}
          {streamingText && (
            <li className="flex min-w-0 items-start justify-start gap-2.5">
              <ChatAvatar avatar={avatar} portrait={portrait} />
              <article
                aria-label={t("chat.streamingResponse")}
                aria-busy="true"
                className={`min-w-0 ${stage && streamingCharacter ? "max-w-full" : "max-w-[85%] sm:max-w-[80%]"} ${streamingCharacter ? "" : "message-bubble bg-assistant-bubble"}`}
                aria-live="off"
              >
                {stage && streamingCharacter && (
                  <StageNameplate name={characterName} />
                )}
                <ExpressionRenderer
                  segments={streamingSegments}
                  characterResponse={streamingCharacter}
                />
              </article>
            </li>
          )}
        </ol>
        {isResponding && (
          <TypingIndicator
            characterName={characterName}
            avatar={avatar}
            portrait={portrait}
          />
        )}
      </div>
    </div>
  );
}
