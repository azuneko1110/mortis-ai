import type { Stage } from "../../character-state/model.ts";

export const avatarPresets = ["sparkles", "moon", "flower", "leaf"] as const;
export type AvatarPreset = (typeof avatarPresets)[number];

export const initiativeLevels = ["LOW", "MEDIUM", "HIGH"] as const;
type InitiativeLevel = (typeof initiativeLevels)[number];

export const expressionStyles = [
  "DIALOGUE",
  "ROLEPLAY",
  "LIGHT_NOVEL",
] as const;
export const responseLengths = ["SHORT", "MEDIUM", "DETAILED"] as const;
export interface ExampleDialogue {
  user: string;
  assistant: string;
}
export const exampleDialogueLimits = { count: 10, text: 1000 } as const;
export function isExampleDialogues(value: unknown): value is ExampleDialogue[] {
  return (
    Array.isArray(value) &&
    value.length <= exampleDialogueLimits.count &&
    value.every(
      (item) =>
        item !== null &&
        typeof item === "object" &&
        [item.user, item.assistant].every(
          (text) =>
            typeof text === "string" &&
            text.trim().length > 0 &&
            text.trim().length <= exampleDialogueLimits.text &&
            !text.includes("\0"),
        ),
    )
  );
}
export interface Character {
  exampleDialogues?: ExampleDialogue[];
  expressionStyle?: (typeof expressionStyles)[number];
  responseLength?: (typeof responseLengths)[number];
  internalMonologueEnabled?: boolean;
  initiative?: InitiativeLevel;
  id: string;
  name: string;
  description: string;
  avatar: AvatarPreset | null;
  personality: string;
  systemPrompt: string;
  createdAt: string;
  updatedAt: string;
  /** Set while the character is public. */
  publishedAt?: string | null;
  /** The original author's name when this is a copy of a public character. */
  copiedFromAuthor?: string | null;
}

export interface InitialRelationship {
  stage: Stage;
  familiarity: number;
  trust: number;
  affection: number;
}
export const defaultInitialRelationship: InitialRelationship = {
  stage: "STRANGER",
  familiarity: 0,
  trust: 0,
  affection: 0,
};

export type CharacterInput = Pick<
  Character,
  | "name"
  | "description"
  | "avatar"
  | "personality"
  | "systemPrompt"
  | "exampleDialogues"
  | "initiative"
  | "expressionStyle"
  | "responseLength"
  | "internalMonologueEnabled"
> & {
  /** Only sent when creating a character. */
  initialRelationship?: InitialRelationship;
};
export const characterLimits = {
  name: 80,
  description: 500,
  personality: 2000,
  systemPrompt: 4000,
} as const;
