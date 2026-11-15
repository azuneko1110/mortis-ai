import { useState } from "react";
import type { PortraitAvatar } from "../../portraits/model";
import { Flower2, Leaf, Moon, Sparkles } from "lucide-react";
import type { AvatarPreset } from "../types/character";

const icons = { sparkles: Sparkles, moon: Moon, flower: Flower2, leaf: Leaf };

export function CharacterAvatar({
  avatar,
  large = false,
  portrait,
}: {
  avatar: AvatarPreset | null;
  large?: boolean;
  portrait?: PortraitAvatar;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const source = portrait?.sources.find((src) => !failed.includes(src));
  const Icon = icons[avatar ?? "sparkles"];
  return (
    <span
      aria-hidden={source ? undefined : true}
      className={`flex shrink-0 items-center justify-center rounded-control border border-line bg-accent-surface text-focus ${large ? "size-14" : "size-8"}`}
    >
      {source ? (
        <img
          src={source}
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
        <Icon size={large ? 26 : 17} strokeWidth={1.5} />
      )}
    </span>
  );
}
