import { useState } from "react";
import type { PortraitAvatar } from "../../portraits/model";
import { Flower2, Leaf, Moon, Sparkles } from "lucide-react";
import type { AvatarPreset } from "../types/character";

const icons = { sparkles: Sparkles, moon: Moon, flower: Flower2, leaf: Leaf };

export function CharacterAvatar({
  avatar,
  large = false,
  size,
  portrait,
  priority,
}: {
  avatar: AvatarPreset | null;
  large?: boolean;
  size?: "small" | "medium" | "large" | "card";
  portrait?: PortraitAvatar;
  priority?: "high";
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const source = portrait?.sources.find((src) => !failed.includes(src));
  const displaySize = size ?? (large ? "large" : "small");
  const sizes = {
    small: "size-8",
    medium: "size-11",
    large: "size-14",
    card: "size-20",
  };
  const Icon = icons[avatar ?? "sparkles"];
  return (
    <span
      aria-hidden={source ? undefined : true}
      className={`flex shrink-0 items-center justify-center rounded-control border border-line bg-surface text-ink ${sizes[displaySize]}`}
    >
      {source ? (
        <img
          src={source}
          fetchPriority={priority}
          loading={priority === "high" ? "eager" : "lazy"}
          ref={(image) => {
            if (image?.complete && image.naturalWidth === 0)
              setFailed((items) =>
                items.includes(source) ? items : [...items, source],
              );
          }}
          alt={portrait?.alt ?? ""}
          className="size-full rounded-control object-cover"
          onError={() =>
            setFailed((items) =>
              items.includes(source) ? items : [...items, source],
            )
          }
        />
      ) : (
        <Icon size={displaySize === "small" ? 17 : 26} strokeWidth={1.5} />
      )}
    </span>
  );
}
