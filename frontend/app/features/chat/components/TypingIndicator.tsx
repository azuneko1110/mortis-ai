import type { PortraitAvatar } from "../../portraits/model";
import { useTranslation } from "react-i18next";
import { ChatAvatar } from "./ChatAvatar";
import type { AvatarPreset } from "../../characters/types/character";

export function TypingIndicator({
  avatar,
  portrait,
}: {
  avatar?: AvatarPreset | null;
  portrait?: PortraitAvatar;
}) {
  const { t } = useTranslation();
  return (
    <div role="status" className="flex items-center gap-2.5 text-sm text-muted">
      <ChatAvatar avatar={avatar} portrait={portrait} />
      <span className="rounded-panel border border-line bg-surface-raised px-4 py-3">
        {t("chat.typing")}
      </span>
    </div>
  );
}
