import { test, expect, api, provider, login } from "./fixtures";

test("saved opt-in drives real asynchronous progression without extra provider calls", async ({
  page,
  request,
  context,
  browser,
  accounts,
}) => {
  const callsBefore = (await (await request.get(provider)).json()).length;
  const embeddingsBefore = (
    await (await request.get(`${provider}/__embeddings`)).json()
  ).length;
  const response = await request.post(`${api}/characters`, {
    data: {
      name: "Disposable progression companion",
      personality: "Thoughtful and calm",
      systemPrompt: "Speak thoughtfully",
      avatar: "moon",
    },
  });
  expect(response.status()).toBe(201);
  const character = await response.json(),
    base = `${api}/characters/${character.id}/state`;
  const read = async () => (await request.get(base)).json();
  expect((await read()).settings).toMatchObject({
    mode: "MANUAL",
    basicProgressionEnabled: false,
    basicProgressionEffective: false,
  });
  await page.goto(`/characters/${character.id}/state`);
  const toggle = page.getByRole("switch", {
    name: "Enable basic progression",
    exact: true,
  });
  const save = page.getByRole("button", {
    name: "Save character state",
    exact: true,
  });
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await page.getByLabel("Familiarity", { exact: true }).fill("9");
  await page.getByLabel("Trust", { exact: true }).fill("10");
  await save.click();
  await expect(
    page.locator(".character-state-dashboard footer").getByRole("status"),
  ).toHaveText("All changes saved");
  expect((await read()).settings).toMatchObject({
    mode: "MANUAL",
    basicProgressionEnabled: true,
    basicProgressionEffective: true,
  });
  const conversation = await (
    await request.post(`${api}/conversations`, {
      data: {
        title: "Disposable progression dialogue",
        characterId: character.id,
      },
    })
  ).json();
  await page.goto(`/?conversation=${conversation.id}`);
  await page
    .getByRole("textbox", { name: "Your message", exact: true })
    .fill(
      "Exploring ancient ruins beneath the silver desert reveals buried stories.",
    );
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await page
    .getByRole("button", { name: "Character events", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Character events",
    exact: true,
  });
  await expect(
    dialog.getByRole("region", { name: "Current relationship" }),
  ).toContainText("Familiarity: 10 · Trust: 10", { timeout: 10_000 });
  await expect(
    dialog.getByRole("region", { name: "Current relationship" }),
  ).toContainText("Stranger");
  await expect(dialog).toContainText(
    "No character events are currently assigned to this character.",
  );
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("textbox", { name: "Your message", exact: true }),
  ).toBeEditable();
  expect(
    await (
      await request.get(`${api}/conversations/${conversation.id}/messages`)
    ).json(),
  ).toHaveLength(2);
  expect(
    (await (await request.get(provider)).json()).length - callsBefore,
  ).toBe(1);
  expect(
    (await (await request.get(`${provider}/__embeddings`)).json()).length,
  ).toBe(embeddingsBefore);
  // Ownership and CSRF travel through the real backend filters.
  const noCsrf = await context.request.put(base, { data: {} });
  expect(noCsrf.status()).toBe(403);
  const other = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const otherToken = await login(other.request, accounts[1]);
    expect((await other.request.get(base)).status()).toBe(404);
    const state = await read();
    expect(
      (
        await other.request.put(base, {
          headers: { "X-CSRF-TOKEN": otherToken },
          data: {
            familiarity: 10,
            trust: 10,
            stage: "STRANGER",
            mood: "NEUTRAL",
            intensity: 0,
            mode: "MANUAL",
            basicProgressionEnabled: false,
            relationshipVersion: state.relationship.version,
            emotionVersion: state.emotion.version,
            settingsVersion: state.settings.version,
          },
        })
      ).status(),
    ).toBe(404);
  } finally {
    await other.close();
  }
  const second = await (
    await request.post(`${api}/conversations`, {
      data: { title: "Another disposable dialogue", characterId: character.id },
    })
  ).json();
  await page.goto(`/?conversation=${second.id}`);
  await page
    .getByRole("button", { name: "Character events", exact: true })
    .click();
  await expect(
    dialog.getByRole("region", { name: "Current relationship" }),
  ).toContainText("Familiarity: 10 · Trust: 10");
  await page.keyboard.press("Escape");
  await page.goto(`/characters/${character.id}/state`);
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await save.click();
  await expect(
    page.locator(".character-state-dashboard footer").getByRole("status"),
  ).toHaveText("All changes saved");
  expect((await read()).relationship).toMatchObject({
    familiarity: 10,
    trust: 10,
    stage: "STRANGER",
  });
  await toggle.check();
  await page.getByLabel("State evaluation mode").selectOption("OFF");
  await save.click();
  await expect(
    page.locator(".character-state-dashboard footer").getByRole("status"),
  ).toHaveText("All changes saved");
  expect((await read()).settings).toMatchObject({
    mode: "OFF",
    basicProgressionEnabled: true,
    basicProgressionEffective: false,
  });
  await expect(
    page.getByText("Saved status: Progression paused by OFF mode", {
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Reset character state", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm reset", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(toggle).not.toBeChecked();
  expect((await read()).relationship).toMatchObject({
    familiarity: 0,
    trust: 0,
    stage: "STRANGER",
  });
  expect((await read()).settings).toMatchObject({
    mode: "MANUAL",
    basicProgressionEnabled: false,
    basicProgressionEffective: false,
  });
  expect(
    await (
      await request.get(`${api}/conversations/${conversation.id}/messages`)
    ).json(),
  ).toHaveLength(2);
  expect(
    (await (await request.get(provider)).json()).length - callsBefore,
  ).toBe(1);
});
