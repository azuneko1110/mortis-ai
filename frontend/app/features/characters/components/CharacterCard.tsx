import type { ReactNode } from "react";
import { Link } from "react-router";
import type { PortraitAvatar } from "../../portraits/model";
import type { Character } from "../types/character";
import { CharacterPicture } from "./CharacterPicture";

/** A character in a list. The whole card opens `to`; `actions` stay separate buttons. */
export function CharacterCard({
  character,
  portrait,
  to,
  note,
  actions,
}: {
  character: Pick<Character, "name" | "description" | "avatar">;
  portrait: PortraitAvatar;
  to: string;
  note?: string;
  actions?: ReactNode;
}) {
  const { name, description, avatar } = character;
  return (
    <li className="tile group relative flex min-w-0 flex-col has-[h3_a:focus-visible]:outline-2 has-[h3_a:focus-visible]:outline-offset-2 has-[h3_a:focus-visible]:outline-focus">
      <div className="character-card-cover">
        <CharacterPicture
          avatar={avatar}
          portrait={portrait}
          className="size-full object-cover object-top motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover:scale-[1.03]"
        />
      </div>
      <div className="flex flex-1 flex-col gap-1 px-3.5 pb-3.5 pt-3 sm:px-4">
        <h3 className="text-base font-bold leading-6 sm:text-lg">
          <Link
            to={to}
            title={name}
            className="line-clamp-2 rounded-sm text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 after:content-['']"
          >
            {name}
          </Link>
        </h3>
        {note && (
          <p className="text-xs text-muted [overflow-wrap:anywhere]">{note}</p>
        )}
        <div className="mt-auto flex flex-wrap items-end justify-end gap-2">
          {description && (
            <p className="line-clamp-2 min-w-24 flex-1 self-start whitespace-pre-wrap text-sm leading-[1.55] text-muted [overflow-wrap:anywhere]">
              {description}
            </p>
          )}
          {actions && <div className="relative z-10">{actions}</div>}
        </div>
      </div>
    </li>
  );
}
