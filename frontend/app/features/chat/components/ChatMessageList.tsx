import type { PortraitAvatar } from "../../portraits/model";
import { ExpressionRenderer } from "../expression/ExpressionRenderer";
import type { ExpressionSegment } from "../expression/parser";
import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { ChatMessage as Message } from "../types/chat";
import { ChatMessage } from "./ChatMessage";
import { TypingIndicator } from "./TypingIndicator";
import type { AvatarPreset } from "../../characters/types/character";

interface ChatMessageListProps {
  messages: Message[];
  isResponding: boolean;
  streamingText: string;
  streamingSegments: ExpressionSegment[];
  avatar?: AvatarPreset | null;
  portrait?: PortraitAvatar;
}

export function ChatMessageList({
  messages,
  isResponding,
  avatar,
  portrait,
  streamingText,
  streamingSegments,
}: ChatMessageListProps) {
  const { t } = useTranslation();
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const lastSubmission = useRef<string | undefined>(undefined);
  const submission = messages
    .filter((message) => message.role === "user")
    .at(-1)?.id;

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    if (nearBottom.current || submission !== lastSubmission.current) {
      element.scrollTop = element.scrollHeight;
      nearBottom.current = true;
    }
    lastSubmission.current = submission;
  }, [messages, isResponding, submission, streamingText]);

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
      <div ref={content} className="mx-auto max-w-3xl space-y-6">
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
              avatar={avatar}
              portrait={portrait}
            />
          ))}
          {streamingText && (
            <li className="flex justify-start">
              <article
                aria-label={t("chat.streamingResponse")}
                aria-busy="true"
                className="assistant-bubble max-w-full whitespace-pre-wrap text-sm [overflow-wrap:anywhere]"
                aria-live="off"
              >
                <ExpressionRenderer segments={streamingSegments} />
              </article>
            </li>
          )}
        </ol>
        {isResponding && (
          <TypingIndicator avatar={avatar} portrait={portrait} />
        )}
      </div>
    </div>
  );
}
