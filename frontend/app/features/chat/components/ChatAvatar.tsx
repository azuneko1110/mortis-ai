import type { PortraitAvatar } from "../../portraits/model";
import { CharacterAvatar } from "../../characters/components/CharacterAvatar";
import type { AvatarPreset } from "../../characters/types/character";

export function ChatAvatar({
  avatar,
  portrait,
}: {
  avatar?: AvatarPreset | null;
  portrait?: PortraitAvatar;
}) {
  return <CharacterAvatar avatar={avatar ?? null} portrait={portrait} />;
}
