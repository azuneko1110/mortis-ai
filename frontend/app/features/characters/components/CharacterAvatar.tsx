import type { PortraitAvatar } from "../../portraits/model";
import type { AvatarPreset } from "../types/character";
import { CharacterPicture } from "./CharacterPicture";

const sizes = {
  small: "size-8.5",
  medium: "size-11",
  large: "size-14",
  card: "size-20",
};

/** A small square portrait. */
export function CharacterAvatar({
  avatar,
  size = "small",
  portrait,
  priority,
}: {
  avatar: AvatarPreset | null;
  size?: keyof typeof sizes;
  portrait?: PortraitAvatar;
  priority?: "high";
}) {
  return (
    <span
      className={`block shrink-0 overflow-hidden rounded-control bg-surface ${sizes[size]}`}
    >
      <CharacterPicture
        avatar={avatar}
        portrait={portrait}
        priority={priority}
        className="size-full object-cover"
      />
    </span>
  );
}
