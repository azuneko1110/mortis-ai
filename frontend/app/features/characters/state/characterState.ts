import { promotionMinimums, stages } from "../../character-state/model.ts";
import {
  avatarPresets,
  isExampleDialogues,
  characterLimits,
  type Character,
  type CharacterInput,
  type InitialRelationship,
} from "../types/character.ts";

type CharacterField = keyof CharacterInput;
export type CharacterErrors = Partial<
  Record<
    CharacterField,
    | "required"
    | "tooLong"
    | "invalidAvatar"
    | "invalidExamples"
    | "invalidRelationship"
  >
>;

export function normalizeCharacter(input: CharacterInput): CharacterInput {
  return {
    name: input.name.trim(),
    description: input.description.trim(),
    avatar: input.avatar,
    personality: input.personality.trim(),
    systemPrompt: input.systemPrompt.trim(),
    ...(input.exampleDialogues === undefined
      ? {}
      : {
          exampleDialogues: input.exampleDialogues.map((example) => ({
            user: example.user.trim(),
            assistant: example.assistant.trim(),
          })),
        }),
    ...(input.initiative === undefined ? {} : { initiative: input.initiative }),
    ...(input.expressionStyle === undefined
      ? {}
      : { expressionStyle: input.expressionStyle }),
    ...(input.responseLength === undefined
      ? {}
      : { responseLength: input.responseLength }),
    ...(input.internalMonologueEnabled === undefined
      ? {}
      : { internalMonologueEnabled: input.internalMonologueEnabled }),
  };
}

function isInitialRelationship(value: InitialRelationship) {
  const { stage, familiarity, trust, affection } = value;
  return (
    stages.includes(stage) &&
    [familiarity, trust, affection].every(
      (score) => Number.isInteger(score) && score >= 0 && score <= 100,
    ) &&
    familiarity >= promotionMinimums[stage].familiarity &&
    trust >= promotionMinimums[stage].trust
  );
}

export function validateCharacter(input: CharacterInput): CharacterErrors {
  const errors: CharacterErrors = {};
  if (
    input.exampleDialogues !== undefined &&
    !isExampleDialogues(input.exampleDialogues)
  )
    errors.exampleDialogues = "invalidExamples";
  if (!input.name.trim()) errors.name = "required";
  for (const field of Object.keys(
    characterLimits,
  ) as (keyof typeof characterLimits)[]) {
    if (input[field].trim().length > characterLimits[field])
      errors[field] = "tooLong";
  }
  if (input.avatar !== null && !avatarPresets.includes(input.avatar))
    errors.avatar = "invalidAvatar";
  if (
    input.initialRelationship !== undefined &&
    !isInitialRelationship(input.initialRelationship)
  )
    errors.initialRelationship = "invalidRelationship";
  return errors;
}

type CharacterAction =
  | { type: "restore"; characters: Character[] }
  | { type: "create"; character: Character }
  | { type: "update"; id: string; input: CharacterInput; at: string }
  | { type: "delete"; id: string };

export function characterReducer(
  characters: Character[],
  action: CharacterAction,
): Character[] {
  switch (action.type) {
    case "restore":
      return action.characters;
    case "create":
      if (
        characters.some((item) => item.id === action.character.id) ||
        Object.keys(validateCharacter(action.character)).length
      )
        return characters;
      return [
        ...characters,
        { ...action.character, ...normalizeCharacter(action.character) },
      ];
    case "update":
      if (Object.keys(validateCharacter(action.input)).length)
        return characters;
      return characters.map((item) =>
        item.id === action.id
          ? {
              ...item,
              ...normalizeCharacter(action.input),
              updatedAt:
                action.at > item.updatedAt ? action.at : item.updatedAt,
            }
          : item,
      );
    case "delete":
      return characters.filter((item) => item.id !== action.id);
  }
}
