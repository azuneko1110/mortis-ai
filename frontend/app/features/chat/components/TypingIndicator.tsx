import type { PortraitAvatar } from "../../portraits/model";
import { useTranslation } from "react-i18next";
import { ChatAvatar } from "./ChatAvatar";
import type { AvatarPreset } from "../../characters/types/character";

export function TypingIndicator({
  characterName,
  avatar,
  portrait,
}: {
  characterName?: string;
  avatar?: AvatarPreset | null;
  portrait?: PortraitAvatar;
}) {
  const { t } = useTranslation();
  const name = characterName?.trim();
  return (
    <div role="status" className="flex items-center gap-2.5 text-sm text-muted">
      <ChatAvatar avatar={avatar} portrait={portrait} />
      <span className="typing-text min-w-0 px-4 py-3 [overflow-wrap:anywhere]">
        {name ? t("chat.characterTyping", { name }) : t("chat.typing")}
      </span>
    </div>
  );
}
