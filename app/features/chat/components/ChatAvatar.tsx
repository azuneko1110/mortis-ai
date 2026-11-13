import { CharacterAvatar } from "../../characters/components/CharacterAvatar";
import type { AvatarPreset } from "../../characters/types/character";

export function ChatAvatar({ avatar }: { avatar?: AvatarPreset | null }) {
  return <CharacterAvatar avatar={avatar ?? null} />;
}
