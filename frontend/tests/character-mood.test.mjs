import test from "node:test";
import assert from "node:assert/strict";
import {
  hasMoodToShow,
  newerState,
} from "../app/features/character-state/mood.ts";

const id = "00000000-0000-0000-0000-000000000001";
const state = ({
  characterId = id,
  mood = "NEUTRAL",
  stage = "STRANGER",
  emotionVersion = 0,
  relationshipVersion = 0,
} = {}) => ({
  characterId,
  relationship: { stage, version: relationshipVersion },
  emotion: { mood, version: emotionVersion },
});

test("chat mood keeps the page load until a newer confirmed read arrives", () => {
  const loaded = state({ mood: "CALM", emotionVersion: 3 });
  const older = state({ mood: "SAD", emotionVersion: 2 });
  const newer = state({ mood: "WORRIED", emotionVersion: 4 });
  assert.equal(newerState(loaded, null, id), loaded);
  assert.equal(newerState(loaded, older, id), loaded);
  assert.equal(newerState(loaded, newer, id), newer);
});

test("chat mood ignores state that belongs to another character", () => {
  const other = state({
    characterId: "00000000-0000-0000-0000-000000000002",
    mood: "HAPPY",
  });
  assert.equal(newerState(other, null, id), null);
  assert.equal(newerState(null, other, id), null);
  assert.equal(newerState(state(), other, undefined), null);
});

test("header mood line appears only once there is something to show", () => {
  assert.equal(hasMoodToShow(null), false);
  assert.equal(hasMoodToShow(state()), false);
  assert.equal(hasMoodToShow(state({ mood: "SAD" })), true);
  assert.equal(hasMoodToShow(state({ stage: "FAMILIAR" })), true);
});
