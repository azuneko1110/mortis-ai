import {
  avatarPresets,
  type Character,
} from "../characters/types/character.ts";
import { portraitSlots, type PortraitSlot } from "../portraits/model.ts";
import { character, isId } from "../../lib/api/models.ts";
import type { NavigationPage } from "../../lib/api/navigation";

export interface PublicCard {
  id: string;
  name: string;
  description: string;
  avatar: Character["avatar"];
  author: string;
  /** Published by the signed-in account itself. */
  mine: boolean;
  publishedAt: string;
  /** Same as publishedAt, for the shared paging hook. */
  createdAt: string;
  portraitId: string | null;
}
export interface PublicLore {
  id: string;
  name: string;
  content: string;
  keywords: string[];
}
export interface PublicCharacter {
  character: Character;
  author: string;
  mine: boolean;
  portraits: { id: string; expression: PortraitSlot }[];
  lore: PublicLore[];
}

const invalid = (): never => {
  throw new Error("Invalid public character");
};
const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;

function card(v: unknown): PublicCard {
  if (
    !object(v) ||
    !text(v.author) ||
    !isId(v.id) ||
    !text(v.name) ||
    typeof v.description !== "string" ||
    !(v.avatar === null || avatarPresets.some((a) => a === v.avatar)) ||
    typeof v.mine !== "boolean" ||
    typeof v.publishedAt !== "string" ||
    !Number.isFinite(Date.parse(v.publishedAt)) ||
    !(v.portraitId === null || isId(v.portraitId))
  )
    return invalid();
  return {
    id: v.id,
    name: v.name,
    description: v.description,
    avatar: v.avatar as PublicCard["avatar"],
    author: v.author,
    mine: v.mine,
    publishedAt: v.publishedAt,
    createdAt: v.publishedAt,
    portraitId: v.portraitId,
  };
}

/** One page of the backend's list. */
export function publicCards(v: unknown): NavigationPage<PublicCard> {
  if (
    !object(v) ||
    !Array.isArray(v.items) ||
    v.items.length > 50 ||
    !(
      v.nextCursor === null ||
      (typeof v.nextCursor === "string" &&
        v.nextCursor.length > 0 &&
        v.nextCursor.length <= 80)
    )
  )
    return invalid();
  return {
    items: v.items.map(card),
    nextCursor: v.nextCursor,
    focused: null,
  };
}

function lore(v: unknown): PublicLore {
  if (
    !object(v) ||
    !isId(v.id) ||
    typeof v.name !== "string" ||
    typeof v.content !== "string" ||
    !Array.isArray(v.keywords) ||
    !v.keywords.every((keyword) => typeof keyword === "string")
  )
    return invalid();
  return { id: v.id, name: v.name, content: v.content, keywords: v.keywords };
}

export function publicCharacter(v: unknown): PublicCharacter {
  if (
    !object(v) ||
    !text(v.author) ||
    typeof v.mine !== "boolean" ||
    !Array.isArray(v.portraits) ||
    !Array.isArray(v.lore)
  )
    return invalid();
  return {
    character: character({
      ...v,
      createdAt: v.publishedAt,
      updatedAt: v.publishedAt,
    }),
    author: v.author,
    mine: v.mine,
    portraits: v.portraits.map((item: unknown) =>
      object(item) &&
      isId(item.id) &&
      portraitSlots.some((slot) => slot === item.expression)
        ? { id: item.id, expression: item.expression as PortraitSlot }
        : invalid(),
    ),
    lore: v.lore.map(lore),
  };
}

/** The portrait id only versions the URL, so a replaced image is fetched again. */
/** Public character pages belong to the characters entry of the navigation. */
export const onCharacterPage = (pathname: string) =>
  /^\/(characters|discover)(\/|$)/.test(pathname);

export const publicPortraitUrl = (
  characterId: string,
  portrait: { id: string; expression: PortraitSlot },
  avatar = false,
) =>
  `/resources/public-portraits/${encodeURIComponent(characterId)}/${portrait.expression}?v=${encodeURIComponent(portrait.id)}${avatar ? "&variant=avatar" : ""}`;
