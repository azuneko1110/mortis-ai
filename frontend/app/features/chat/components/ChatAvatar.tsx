import type { PortraitAvatar } from "../../portraits/model";
import { CharacterAvatar } from "../../characters/components/CharacterAvatar";
import type { AvatarPreset } from "../../characters/types/character";
import { useChatStyle } from "../style/ChatStyleProvider";

export function ChatAvatar({
  avatar,
  portrait,
}: {
  avatar?: AvatarPreset | null;
  portrait?: PortraitAvatar;
}) {
  // The visual novel stage shows the portrait once, beside the story.
  if (useChatStyle().style === "VISUAL_NOVEL") return null;
  return <CharacterAvatar avatar={avatar ?? null} portrait={portrait} />;
}
