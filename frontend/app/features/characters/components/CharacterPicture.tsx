import { useState } from "react";
import type { PortraitAvatar } from "../../portraits/model";
import type { AvatarPreset } from "../types/character";
import { PresetCover } from "./PresetCover";

/** The first portrait that loads, else the preset's picture. Fills its container. */
export function CharacterPicture({
  avatar,
  portrait,
  priority,
  className = "size-full object-cover object-top",
}: {
  avatar: AvatarPreset | null;
  portrait?: PortraitAvatar;
  priority?: "high";
  className?: string;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const source = portrait?.sources.find((src) => !failed.includes(src));
  if (!source) return <PresetCover avatar={avatar} />;
  const fail = () =>
    setFailed((items) => (items.includes(source) ? items : [...items, source]));
  return (
    <img
      key={source}
      src={source}
      alt={portrait?.alt ?? ""}
      fetchPriority={priority}
      loading={priority === "high" ? "eager" : "lazy"}
      // An image can fail before hydration attaches onError.
      ref={(image) => {
        if (image?.complete && image.naturalWidth === 0) fail();
      }}
      onError={fail}
      className={className}
    />
  );
}
