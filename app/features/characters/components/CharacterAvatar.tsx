import { Flower2, Leaf, Moon, Sparkles } from "lucide-react";
import type { AvatarPreset } from "../types/character";

const icons = { sparkles: Sparkles, moon: Moon, flower: Flower2, leaf: Leaf };

export function CharacterAvatar({
  avatar,
  large = false,
}: {
  avatar: AvatarPreset | null;
  large?: boolean;
}) {
  const Icon = icons[avatar ?? "sparkles"];
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-control border border-line bg-accent-surface text-focus ${large ? "size-14" : "size-8"}`}
    >
      <Icon size={large ? 26 : 17} strokeWidth={1.5} />
    </span>
  );
}
