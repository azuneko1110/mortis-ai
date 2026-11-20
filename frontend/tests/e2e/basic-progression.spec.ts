import {
  test,
  expect,
  input,
  assistantMessages,
  finishReply,
  setLanguage,
} from "./fixtures";
import type { Page } from "@playwright/test";
const api = "http://127.0.0.1:4199";
const toggle = (page: Page) =>
  page.getByRole("switch", { name: "Enable basic progression", exact: true });
const save = (page: Page) =>
  page.getByRole("button", { name: "Save character state", exact: true });
const saveStatus = (page: Page) =>
  page
    .getByRole("region", { name: "Relationship and mood", exact: true })
    .locator("footer")
    .getByRole("status");
async function create(page: Page) {
  const c = await (
    await page.request.post(`${api}/__seed/api/v1/characters`, {
      data: {
        name: "Progression companion",
        personality: "Thoughtful",
        avatar: "moon",
      },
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
async function update(page: Page, id: string, extra: Record<string, unknown>) {
  const state = await stored(page, id);
  const response = await page.request.put(
    `${api}/__seed/api/v1/characters/${id}/state`,
    {
      data: {
        familiarity: state.relationship.familiarity,
        trust: state.relationship.trust,
        stage: state.relationship.stage,
        mood: state.emotion.mood,
        intensity: state.emotion.intensity,
        mode: state.settings.mode,
        relationshipVersion: state.relationship.version,
        emotionVersion: state.emotion.version,
        settingsVersion: state.settings.version,
        ...extra,
      },
    },
  );
  expect(response.ok()).toBe(true);
}
test("progression is a saved draft, preserves OFF preference and reset disables it", async ({
  page,
}) => {
  const id = await create(page);
  await expect(toggle(page)).not.toBeChecked();
  await expect(
    page.getByText("Saved status: Disabled", { exact: true }),
  ).toBeVisible();
  await toggle(page).focus();
  await page.keyboard.press("Space");
  await expect(toggle(page)).toBeFocused();
  await expect(toggle(page)).toBeChecked();
  await expect(
    page.getByText("Changes take effect after saving.", { exact: true }),
  ).toBeVisible();
  expect((await stored(page, id)).settings.basicProgressionEnabled).toBe(false);
  await page.request.post(`${api}/__fault`, {
    data: { method: "PUT", path: "/state", delay: 600 },
  });
  await save(page).click();
  await expect(saveStatus(page)).toContainText("Updating character state");
  await expect(
    page.getByText("Saved status: Enabled", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(toggle(page)).toBeChecked();
  await page.getByLabel("State evaluation mode").selectOption("OFF");
  await save(page).click();
  await expect(
    page.getByText("Saved status: Progression paused by OFF mode", {
      exact: true,
    }),
  ).toBeVisible();
  expect((await stored(page, id)).settings).toMatchObject({
    mode: "OFF",
    basicProgressionEnabled: true,
    basicProgressionEffective: false,
  });
  await page.getByLabel("State evaluation mode").selectOption("MANUAL");
  await save(page).click();
  await expect(
    page.getByText("Saved status: Enabled", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Reset character state", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm reset", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(toggle(page)).not.toBeChecked();
  expect((await stored(page, id)).settings.basicProgressionEnabled).toBe(false);
});
test("save failures and stale versions retain the toggle draft until explicit refresh", async ({
  page,
}) => {
  const id = await create(page);
  await toggle(page).check();
  await page.request.post(`${api}/__fault`, {
    data: { method: "PUT", path: "/state", status: 503 },
  });
  await save(page).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(toggle(page)).toBeChecked();
  expect((await stored(page, id)).settings.basicProgressionEnabled).toBe(false);
  await update(page, id, { familiarity: 7 });
  await save(page).click();
  await expect(page.getByRole("alert")).toContainText(
    "Character state changed",
  );
  await expect(toggle(page)).toBeChecked();
  expect((await stored(page, id)).relationship.familiarity).toBe(7);
  await page
    .getByRole("button", { name: "Refresh state", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Discard and refresh", exact: true })
    .click();
  await expect(toggle(page)).not.toBeChecked();
  await expect(page.getByLabel("Familiarity", { exact: true })).toHaveValue(
    "7",
  );
});
for (const width of [1440, 320])
  test(`switch remains accessible and scoped at ${width}px in both locales`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 740 });
    const first = await create(page);
    await toggle(page).check();
    // Keep revalidation open so the layout and Save Bar both expose status
    // messages, reproducing the overlapping live regions seen in CI.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const revalidation = page.waitForRequest(
      (request) =>
        request.method() === "GET" &&
        new URL(request.url()).pathname === `/characters/${first}/state.data`,
    );
    await page.route(`**/characters/${first}/state.data*`, async (route) => {
      if (route.request().method() === "GET") await gate;
      await route.continue();
    });
    try {
      await save(page).click();
      await revalidation;
      await expect(
        page.getByRole("status").filter({ hasText: /^Loading…$/ }),
      ).toBeVisible();
      await expect(saveStatus(page)).toContainText("Updating character state");
    } finally {
      release();
    }
    await expect(saveStatus(page)).toHaveText("All changes saved");
    await create(page);
    await expect(toggle(page)).not.toBeChecked();
    await page.goto(`/characters/${first}/state`);
    await expect(toggle(page)).toBeChecked();
    await setLanguage(page, "zh-CN");
    const chinese = page.getByRole("switch", {
      name: "启用基础成长",
      exact: true,
    });
    await expect(chinese).toBeChecked();
    await chinese.focus();
    await page.keyboard.press("Space");
    await expect(chinese).not.toBeChecked();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: test.info().outputPath(`progression-${width}.png`),
    });
  });
const panel = (page: Page) =>
  page.getByRole("dialog", { name: "Character events", exact: true });
async function chat(page: Page) {
  const id = await create(page);
  await update(page, id, { basicProgressionEnabled: true });
  const conv = await (
    await page.request.post(`${api}/__seed/api/v1/conversations`, {
      data: { title: "Progression chat", characterId: id },
    })
  ).json();
  await page.goto(`/?conversation=${conv.id}`);
  return id;
}
test("completed turns quietly reconcile asynchronous scores and server event availability with bounded reads", async ({
  page,
}) => {
  const id = await chat(page);
  const story = {
    eventId: "threshold",
    title: "A shared moment",
    status: "LOCKED",
    introduction: "Authored scene",
    choices: [],
  };
  await page.request.post(`${api}/__events`, {
    data: { characterId: id, events: [story] },
  });
  let reads = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === `/resources/character-state/${id}`)
      reads++;
  });
  await input(page).fill("We explore a beautiful mountain landscape together.");
  await input(page).press("Enter");
  expect(reads).toBe(0);
  await page
    .getByRole("button", { name: "Character Events", exact: true })
    .click();
  await expect(panel(page)).toContainText("Locked");
  await finishReply(page);
  await expect.poll(() => reads).toBe(1);
  // Simulate only the delayed authoritative result; this fixture does not score turns.
  await update(page, id, { familiarity: 10, trust: 10 });
  await page.request.post(`${api}/__events`, {
    data: { characterId: id, events: [{ ...story, status: "AVAILABLE" }] },
  });
  await page.clock.runFor(1500);
  await expect(
    panel(page).getByRole("region", { name: "Current relationship" }),
  ).toContainText("Familiarity: 10 · Trust: 10");
  await expect(
    panel(page).getByRole("button", { name: "Start event", exact: true }),
  ).toBeEnabled();
  await expect(
    panel(page).getByRole("region", { name: "Current relationship" }),
  ).toContainText("Stranger");
  await page.clock.runFor(10_000);
  await expect.poll(() => reads).toBe(3);
  await page.clock.runFor(30_000);
  expect(reads).toBe(3);
  expect(
    await (await page.request.get(`${api}/__event-requests`)).json(),
  ).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(assistantMessages(page)).toHaveCount(1);
  await input(page).fill("Draft remains editable");
  await expect(input(page)).toHaveValue("Draft remains editable");
  await expect(page.getByRole("alert")).toHaveCount(0);
});
test("a failed quiet read does not remove the completed response or block the composer", async ({
  page,
}) => {
  await chat(page);
  await page.request.post(`${api}/__fault`, {
    data: { method: "GET", path: "/state", status: 503 },
  });
  await input(page).fill(
    "An ordinary conversation remains independent from progression.",
  );
  await input(page).press("Enter");
  await finishReply(page);
  await expect(assistantMessages(page)).toHaveCount(1);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await input(page).fill("Still editing");
  await expect(input(page)).toHaveValue("Still editing");
});

test("quiet invalidation preserves authored scene and uncertain choice identity", async ({
  page,
}) => {
  const id = await chat(page);
  await page.request.post(`${api}/__events`, {
    data: {
      characterId: id,
      events: [
        {
          eventId: "scene",
          title: "Shared story",
          status: "AVAILABLE",
          introduction: "A quiet authored scene.",
          choices: [
            {
              id: "stay",
              text: "Stay together",
              outcomeId: "stayed",
              familiarity: 1,
              trust: 1,
              narration: "A peaceful ending.",
            },
          ],
        },
      ],
    },
  });
  await input(page).fill(
    "We discuss the changing stars above the ancient valley.",
  );
  await input(page).press("Enter");
  await page
    .getByRole("button", { name: "Character Events", exact: true })
    .click();
  await panel(page)
    .getByRole("button", { name: "Start event", exact: true })
    .click();
  await expect(panel(page).getByText("A quiet authored scene.")).toBeVisible();
  await page.request.post(`${api}/__fault`, {
    data: { method: "POST", path: "/choices", status: 503 },
  });
  await page.request.post(`${api}/__fault`, {
    data: { method: "GET", path: "/events/scene", status: 503 },
  });
  await panel(page)
    .getByRole("button", { name: "Stay together", exact: true })
    .click();
  await expect(panel(page).getByRole("alert")).toBeVisible();
  const identities = () =>
    page.evaluate(() =>
      Object.entries(sessionStorage).filter(([key]) =>
        key.startsWith("mortis:event-operation:"),
      ),
    );
  const before = await identities();
  expect(before).toHaveLength(1);
  await page.request.post(`${api}/__advance`);
  await page.clock.runFor(1100);
  await expect(assistantMessages(page)).toHaveCount(1);
  await update(page, id, { familiarity: 1 });
  await page.clock.runFor(1600);
  await expect(
    panel(page).getByRole("region", { name: "Current relationship" }),
  ).toContainText("Familiarity: 1");
  await expect(panel(page).getByText("A quiet authored scene.")).toBeVisible();
  expect(await identities()).toEqual(before);
  await expect(
    panel(page).getByRole("button", { name: /Stay together/ }),
  ).toBeDisabled();
});

test("switching characters cancels follow-up reads from the previous conversation", async ({
  page,
}) => {
  const first = await chat(page);
  let firstReads = 0;
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === `/resources/character-state/${first}`
    )
      firstReads++;
  });
  await input(page).fill(
    "We walk through the peaceful woodland beside the river.",
  );
  await input(page).press("Enter");
  await finishReply(page);
  await expect.poll(() => firstReads).toBe(1);
  await chat(page);
  await page
    .getByRole("button", { name: "Character Events", exact: true })
    .click();
  await expect(
    panel(page).getByRole("region", { name: "Current relationship" }),
  ).toContainText("Familiarity: 0 · Trust: 0");
  await page.clock.runFor(10_000);
  expect(firstReads).toBe(1);
});
