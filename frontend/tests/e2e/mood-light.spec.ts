import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
const api = "http://127.0.0.1:4199/__seed/api/v1";

async function seed(page: Page) {
  const character = await (
    await page.request.post(`${api}/characters`, {
      data: { name: "Mood companion", personality: "Warm", avatar: "moon" },
    })
  ).json();
  const chat = await (
    await page.request.post(`${api}/conversations`, {
      data: { title: "Mood chat", characterId: character.id },
    })
  ).json();
  return { id: character.id as string, chat: chat.id as string };
}

async function setMood(
  page: Page,
  id: string,
  mood: string,
  intensity: number,
) {
  const state = await (
    await page.request.get(`${api}/characters/${id}/state`)
  ).json();
  const response = await page.request.put(`${api}/characters/${id}/state`, {
    data: {
      familiarity: state.relationship.familiarity,
      trust: state.relationship.trust,
      stage: state.relationship.stage,
      mood,
      intensity,
      mode: state.settings.mode,
      relationshipVersion: state.relationship.version,
      emotionVersion: state.emotion.version,
      settingsVersion: state.settings.version,
    },
  });
  expect(response.ok()).toBe(true);
}

const saveBubble = (page: Page, value: string) =>
  page.context().addCookies([
    {
      name: "mortis-ai.character-bubble",
      value,
      url: "http://127.0.0.1:4173",
    },
  ]);
const scope = (page: Page) => page.locator(".mood-scope");
const moodLine = (page: Page) => page.getByTestId("character-mood");
const bubbleColor = (page: Page) =>
  scope(page).evaluate((element) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--color-character-bubble)";
    element.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });

test("chat column takes its tint and accents from the character's mood", async ({
  page,
}) => {
  const { id, chat } = await seed(page);
  // Only a bubble that matches the theme follows the mood.
  await saveBubble(page, "AUTO");
  await page.goto(`/?conversation=${chat}`);
  await expect(scope(page)).toHaveAttribute("data-mood", "NEUTRAL");
  await expect(moodLine(page)).toHaveCount(0);
  const neutral = await scope(page).evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );

  await setMood(page, id, "WORRIED", 70);
  await page.reload();
  await expect(scope(page)).toHaveAttribute("data-mood", "WORRIED");
  await expect(moodLine(page)).toHaveText("Worried · Stranger");
  expect(await bubbleColor(page)).toBe("rgb(106, 76, 168)");
  await expect
    .poll(() =>
      scope(page).evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      ),
    )
    .not.toBe(neutral);
});

test("a picked bubble color stays when the mood changes", async ({ page }) => {
  const { id, chat } = await seed(page);
  await setMood(page, id, "WORRIED", 70);
  await saveBubble(page, "LIGHT_BLUE");
  await page.goto(`/?conversation=${chat}`);
  await expect(scope(page)).toHaveAttribute("data-mood", "WORRIED");
  expect(await bubbleColor(page)).toBe("rgb(207, 223, 240)");
});

test("pages outside a chat keep the neutral theme", async ({ page }) => {
  const { id } = await seed(page);
  await setMood(page, id, "SAD", 50);
  await page.goto(`/characters/${id}`);
  await expect(scope(page)).not.toHaveAttribute("data-mood");
});
