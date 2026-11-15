export const avatarPresets = ["sparkles", "moon", "flower", "leaf"] as const;
export type AvatarPreset = (typeof avatarPresets)[number];

export const initiativeLevels = ["LOW", "MEDIUM", "HIGH"] as const;
export type InitiativeLevel = (typeof initiativeLevels)[number];

export interface Character {
  initiative?: InitiativeLevel;
  id: string;
  name: string;
  description: string;
  avatar: AvatarPreset | null;
  personality: string;
  systemPrompt: string;
  createdAt: string;
  updatedAt: string;
}

export type CharacterInput = Pick<
  Character,
  | "name"
  | "description"
  | "avatar"
  | "personality"
  | "systemPrompt"
  | "initiative"
>;
export const characterLimits = {
  name: 80,
  description: 500,
  personality: 2000,
  systemPrompt: 4000,
} as const;
