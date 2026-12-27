import { test, expect, input, finishReply } from "./fixtures";
import type { Page } from "@playwright/test";
const api = "http://127.0.0.1:4199";
const toggle = (page: Page) =>
  page.getByRole("switch", { name: "Enable romance", exact: true });
const save = (page: Page) =>
  page.getByRole("button", { name: "Save character state", exact: true });
async function create(page: Page) {
  const c = await (
    await page.request.post(`${api}/__seed/api/v1/characters`, {
      data: { name: "Romance companion", personality: "Warm", avatar: "moon" },
    })
  ).json();
  await page.goto(`/characters/${c.id}/state`);
  await expect(toggle(page)).toBeVisible();
  return c.id as string;
}
async function stored(page: Page, id: string) {
  return (
    await page.request.get(`${api}/__seed/api/v1/characters/${id}/state`)
  ).json();
}

test("romance is off by default and its settings save with the character state", async ({
  page,
}) => {
  const id = await create(page);
  await expect(toggle(page)).not.toBeChecked();
  await expect(
    page.getByText("Saved status: Off", { exact: true }),
  ).toBeVisible();
  await toggle(page).check();
  await page.getByLabel("Romantic disposition").selectOption("OPEN");
  await page
    .getByLabel("Romantic style", { exact: true })
    .selectOption("TSUNDERE");
  await page.getByLabel("Affection", { exact: true }).fill("20");
  await expect(
    page.getByText("Takes effect after saving.", { exact: true }),
  ).toBeVisible();
  await save(page).click();
  await expect(
    page.getByText("Saved status: Seems fond of you", { exact: true }),
  ).toBeVisible();
  expect((await stored(page, id)).romance).toEqual({
    enabled: true,
    disposition: "OPEN",
    style: "TSUNDERE",
    affection: 20,
    status: "NONE",
    confessionAvailableAt: null,
  });
  await page.reload();
  await expect(toggle(page)).toBeChecked();
  await expect(page.getByLabel("Romantic disposition")).toHaveValue("OPEN");
  await expect(page.getByLabel("Romantic style", { exact: true })).toHaveValue(
    "TSUNDERE",
  );
  await toggle(page).uncheck();
  await save(page).click();
  await expect(
    page.getByText("Saved status: Off", { exact: true }),
  ).toBeVisible();
  expect((await stored(page, id)).romance).toMatchObject({
    enabled: false,
    affection: 20,
    status: "NONE",
  });
});

async function romance(page: Page, id: string, affection: number) {
  const state = await stored(page, id);
  const response = await page.request.put(
    `${api}/__seed/api/v1/characters/${id}/state`,
    {
      data: {
        familiarity: 80,
        trust: 70,
        stage: "CLOSE",
        mood: state.emotion.mood,
        intensity: state.emotion.intensity,
        mode: state.settings.mode,
        relationshipVersion: state.relationship.version,
        emotionVersion: state.emotion.version,
        settingsVersion: state.settings.version,
        romanceEnabled: true,
        romanceDisposition: "OPEN",
        affection,
      },
    },
  );
  expect(response.ok()).toBe(true);
}

test("a confession is sent from chat and the relationship can be ended on the state page", async ({
  page,
}) => {
  const id = await create(page);
  await romance(page, id, 70);
  const conv = await (
    await page.request.post(`${api}/__seed/api/v1/conversations`, {
      data: { title: "Romance chat", characterId: id },
    })
  ).json();
  const sent: unknown[] = [];
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === "/resources/generate" &&
      request.method() === "POST"
    )
      sent.push(request.postDataJSON());
  });
  await page.goto(`/?conversation=${conv.id}`);
  const heart = page.getByRole("button", {
    name: "Confession mode: send the next message as a confession",
    exact: true,
  });
  await expect(heart).toHaveAttribute("aria-pressed", "false");
  await heart.click();
  await expect(heart).toHaveAttribute("aria-pressed", "true");
  await expect(input(page)).toHaveAttribute(
    "placeholder",
    "Write what you want to tell Romance companion…",
  );
  await input(page).fill("I have feelings for you.");
  await page
    .getByRole("button", { name: "Send confession", exact: true })
    .click();
  await finishReply(page);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ confession: true });
  expect((await stored(page, id)).romance.status).toBe("DATING");
  // Dating hides the confession offer once the chat reads the new state.
  await expect(heart).toHaveCount(0);

  await page.goto(`/characters/${id}/state`);
  await expect(
    page.getByText("Saved status: Dating", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "End the relationship", exact: true })
    .click();
  await page.getByRole("button", { name: "End it", exact: true }).click();
  await expect(
    page.getByText("Saved status: Seems fond of you", { exact: true }),
  ).toBeVisible();
  expect((await stored(page, id)).romance).toMatchObject({
    status: "NONE",
    affection: 20,
  });
});

test("choosing Friends only while dating warns, then ends the relationship", async ({
  page,
}) => {
  const id = await create(page);
  await romance(page, id, 70);
  const conv = await (
    await page.request.post(`${api}/__seed/api/v1/conversations`, {
      data: { title: "Romance chat", characterId: id },
    })
  ).json();
  await page.goto(`/?conversation=${conv.id}`);
  await page
    .getByRole("button", {
      name: "Confession mode: send the next message as a confession",
      exact: true,
    })
    .click();
  await input(page).fill("I have feelings for you.");
  await page
    .getByRole("button", { name: "Send confession", exact: true })
    .click();
  await finishReply(page);
  expect((await stored(page, id)).romance.status).toBe("DATING");

  await page.goto(`/characters/${id}/state`);
  const warning = page.getByText("Saving will end your romantic relationship.");
  const disposition = page.locator('select[name="romanceDisposition"]');
  await expect(warning).toHaveCount(0);
  await disposition.selectOption("NEVER");
  await expect(warning).toBeVisible();
  await page.getByRole("button", { name: "Save character state" }).click();
  await expect(warning).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "End the relationship", exact: true }),
  ).toHaveCount(0);
  expect((await stored(page, id)).romance).toMatchObject({
    disposition: "NEVER",
    status: "NONE",
    affection: 70,
  });
});

test("ordinary messages never carry the confession flag", async ({ page }) => {
  const id = await create(page);
  await romance(page, id, 10);
  const conv = await (
    await page.request.post(`${api}/__seed/api/v1/conversations`, {
      data: { title: "Plain chat", characterId: id },
    })
  ).json();
  const sent: unknown[] = [];
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === "/resources/generate" &&
      request.method() === "POST"
    )
      sent.push(request.postDataJSON());
  });
  await page.goto(`/?conversation=${conv.id}`);
  await input(page).fill("How was your day?");
  await input(page).press("Enter");
  await finishReply(page);
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toHaveProperty("confession");
  expect((await stored(page, id)).romance.status).toBe("NONE");
});

for (const initial of [true, false]) {
  test(`changing confession from ${initial} after an unsaved failure sends the current choice`, async ({
    page,
  }) => {
    const id = await create(page);
    await romance(page, id, 70);
    const chat = await (
      await page.request.post(api + "/__seed/api/v1/conversations", {
        data: { title: "Retry mode", characterId: id },
      })
    ).json();
    await page.goto("/?conversation=" + chat.id);
    const heart = page.getByRole("button", { name: /Confession mode:/ });
    if (initial) await heart.click();
    const sent: { requestId: string; confession?: boolean }[] = [];
    await page.route("**/resources/generate", async (route) => {
      sent.push(route.request().postDataJSON());
      await route.fulfill({ status: 503, json: { code: "unavailable" } });
    });
    await input(page).fill("Same words");
    await input(page).press("Enter");
    await expect(heart).toBeEnabled();
    await expect.poll(() => sent.length).toBe(1);
    await heart.click();
    await expect(heart).toHaveAttribute("aria-pressed", String(!initial));
    await input(page).press("Enter");
    await expect.poll(() => sent.length).toBe(2);
    expect(Boolean(sent[0].confession)).toBe(initial);
    expect(Boolean(sent[1].confession)).toBe(!initial);
    expect(sent[1].requestId).not.toBe(sent[0].requestId);
  });
}
