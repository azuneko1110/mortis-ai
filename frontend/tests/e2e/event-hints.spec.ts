import {
  test,
  expect,
  input,
  finishReply,
  conversation,
  setLanguage,
} from "./fixtures";
import type { Page } from "@playwright/test";
const api = "http://127.0.0.1:4199";
const story = {
  eventId: "hint-story",
  title: "A shared practice",
  status: "AVAILABLE",
  introduction: "Private authored scene",
  choices: [
    {
      id: "together",
      text: "Practise together",
      outcomeId: "shared",
      familiarity: 1,
      trust: 1,
      stage: "ACQUAINTANCE",
      narration: "A quiet ending.",
    },
  ],
};
const hint = (page: Page) =>
  page.getByRole("region", {
    name: "New character event unlocked",
    exact: true,
  });
const panel = (page: Page) =>
  page.getByRole("dialog", { name: "Character events", exact: true });
async function state(page: Page, id: string) {
  return (
    await page.request.get(`${api}/__seed/api/v1/characters/${id}/state`)
  ).json();
}
async function saveState(
  page: Page,
  id: string,
  extra: Record<string, unknown> = {},
) {
  const current = await state(page, id);
  expect(
    (
      await page.request.put(`${api}/__seed/api/v1/characters/${id}/state`, {
        data: {
          familiarity: 10,
          trust: 10,
          stage: "STRANGER",
          mood: "NEUTRAL",
          intensity: 0,
          mode: "MANUAL",
          basicProgressionEnabled: true,
          relationshipVersion: current.relationship.version,
          emotionVersion: current.emotion.version,
          settingsVersion: current.settings.version,
          ...extra,
        },
      })
    ).ok(),
  ).toBe(true);
}
async function catalog(page: Page, id: string, events: unknown[]) {
  await page.request.post(`${api}/__events`, {
    data: { characterId: id, events },
  });
}
async function seed(page: Page, status = "AVAILABLE", title = "Hint chat") {
  const character = await (
    await page.request.post(`${api}/__seed/api/v1/characters`, {
      data: {
        name: "Same companion name",
        personality: "Calm",
        avatar: "moon",
      },
    })
  ).json();
  await saveState(page, character.id);
  await catalog(
    page,
    character.id,
    status === "EMPTY"
      ? []
      : [{ ...story, status: status === "LOCKED" ? "LOCKED" : "AVAILABLE" }],
  );
  if (["IN_PROGRESS", "COMPLETED"].includes(status)) {
    const attemptId = crypto.randomUUID(),
      base = `${api}/__seed/api/v1/characters/${character.id}/events/${story.eventId}`;
    expect(
      (
        await page.request.post(`${base}/start`, {
          data: { attemptId, epoch: 0, definitionVersion: 1 },
        })
      ).ok(),
    ).toBe(true);
    if (status === "COMPLETED")
      expect(
        (
          await page.request.post(`${base}/choices`, {
            data: {
              attemptId,
              epoch: 0,
              definitionVersion: 1,
              choiceId: "together",
            },
          })
        ).ok(),
      ).toBe(true);
  }
  const chat = await (
    await page.request.post(`${api}/__seed/api/v1/conversations`, {
      data: { title, characterId: character.id },
    })
  ).json();
  return { character, chat };
}
async function visit(page: Page, chatId: string, characterId: string) {
  const response = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname ===
        `/resources/character-events/${characterId}` &&
      response.request().method() === "GET",
  );
  await page.goto(`/?conversation=${chatId}`);
  await (await response).finished();
}
async function sendTurn(
  page: Page,
  text = "We explore the changing landscape beside a peaceful mountain river.",
) {
  await input(page).fill(text);
  await input(page).press("Enter");
  await finishReply(page);
}
const mutations = async (page: Page) =>
  await (await page.request.get(`${api}/__event-requests`)).json();

test("a confirmed delayed availability read offers one quiet hint and View only opens the existing list", async ({
  page,
}) => {
  const { character, chat } = await seed(page, "LOCKED");
  let lists = 0;
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname ===
        `/resources/character-events/${character.id}` &&
      !new URL(request.url()).search
    )
      lists++;
  });
  await visit(page, chat.id, character.id);
  await expect(hint(page)).toHaveCount(0);
  expect(lists).toBe(1);
  await input(page).fill(
    "We take time to practise the difficult changes in the melody together.",
  );
  await input(page).press("Enter");
  expect(lists).toBe(1);
  await finishReply(page);
  await expect.poll(() => lists).toBe(2);
  await expect(hint(page)).toHaveCount(0);
  await saveState(page, character.id);
  await catalog(page, character.id, [story]);
  await input(page).fill("A draft I want to keep");
  await page.clock.runFor(1500);
  await expect(hint(page)).toBeVisible();
  await expect(input(page)).toBeFocused();
  await expect(input(page)).toHaveValue("A draft I want to keep");
  expect(lists).toBe(3);
  expect(await mutations(page)).toEqual([]);
  await hint(page)
    .getByRole("button", { name: "View event", exact: true })
    .click();
  await expect(panel(page)).toBeVisible();
  await expect(hint(page)).toHaveCount(0);
  await expect(
    panel(page).getByRole("button", { name: "Start event", exact: true }),
  ).toBeEnabled();
  await expect(
    panel(page).getByRole("group", { name: "Event choices" }),
  ).toHaveCount(0);
  expect(await mutations(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(input(page)).toHaveValue("A draft I want to keep");
  await page.clock.runFor(20_000);
  await expect(hint(page)).toHaveCount(0);
});
for (const status of ["EMPTY", "LOCKED", "IN_PROGRESS", "COMPLETED"]) {
  test(`${status} event state does not produce an availability hint`, async ({
    page,
  }) => {
    const { character, chat } = await seed(page, status);
    await visit(page, chat.id, character.id);
    await sendTurn(page);
    await page.clock.runFor(10_000);
    await expect(hint(page)).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
}
test("dismissal survives turns same-character conversations reload and presentation versions", async ({
  page,
}) => {
  const { character, chat } = await seed(page);
  await visit(page, chat.id, character.id);
  await expect(hint(page)).toBeVisible();
  await hint(page)
    .getByRole("button", { name: "Maybe later", exact: true })
    .click();
  await expect(hint(page)).toHaveCount(0);
  await sendTurn(page);
  await page.clock.runFor(10_000);
  await expect(hint(page)).toHaveCount(0);
  const second = await (
    await page.request.post(`${api}/__seed/api/v1/conversations`, {
      data: { title: "Same character again", characterId: character.id },
    })
  ).json();
  await visit(page, second.id, character.id);
  await expect(hint(page)).toHaveCount(0);
  await page.reload();
  await expect(hint(page)).toHaveCount(0);
  await catalog(page, character.id, [{ ...story, definitionVersion: 2 }]);
  await sendTurn(
    page,
    "We discuss a different rhythm and listen to a careful chord change.",
  );
  await expect(hint(page)).toHaveCount(0);
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("mortis:event-hints:v1")!),
  );
  expect(stored).toHaveLength(1);
  expect(stored[0]).toHaveLength(4);
  expect(stored[0][1]).toBe(character.id);
  expect(stored[0][2]).toBe(story.eventId);
  expect(stored[0][3]).toBe(0);
  expect(JSON.stringify(stored)).not.toContain(story.title);
  expect(await mutations(page)).toEqual([]);
  expect((await state(page, character.id)).relationship.stage).toBe("STRANGER");
});
test("character switching preserves chat drafts and isolates hints even with identical names", async ({
  page,
}) => {
  const first = await seed(page, "AVAILABLE", "First hint chat");
  await seed(page, "AVAILABLE", "Second hint chat");
  await visit(page, first.chat.id, first.character.id);
  await expect(hint(page)).toBeVisible();
  await hint(page)
    .getByRole("button", { name: "Maybe later", exact: true })
    .click();
  await input(page).fill("First character draft");
  await conversation(page, "Second hint chat").click();
  await expect(hint(page)).toBeVisible();
  await hint(page)
    .getByRole("button", { name: "Maybe later", exact: true })
    .click();
  await input(page).fill("Second character draft");
  await conversation(page, "First hint chat").click();
  await expect(input(page)).toHaveValue("First character draft");
  await expect(hint(page)).toHaveCount(0);
  await conversation(page, "Second hint chat").click();
  await expect(input(page)).toHaveValue("Second character draft");
  await expect(hint(page)).toHaveCount(0);
});
test("a real reset epoch permits rediscovery while an old dismissed epoch remains suppressed", async ({
  page,
}) => {
  const { character, chat } = await seed(page);
  await visit(page, chat.id, character.id);
  await expect(hint(page)).toBeVisible();
  await hint(page)
    .getByRole("button", { name: "Maybe later", exact: true })
    .click();
  const current = await state(page, character.id);
  expect(
    (
      await page.request.post(
        `${api}/__seed/api/v1/characters/${character.id}/state/reset`,
        {
          data: {
            relationshipVersion: current.relationship.version,
            emotionVersion: current.emotion.version,
            settingsVersion: current.settings.version,
          },
        },
      )
    ).ok(),
  ).toBe(true);
  await saveState(page, character.id);
  await sendTurn(page);
  await expect(hint(page)).toBeVisible();
  const epochs = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("mortis:event-hints:v1")!).map(
      (item: unknown[]) => item[3],
    ),
  );
  expect(epochs).toEqual([0, 1]);
  expect(await mutations(page)).toEqual([]);
});
test("a failed discovery read stays quiet and a later confirmed boundary can recover", async ({
  page,
}) => {
  const { character, chat } = await seed(page);
  await page.request.post(`${api}/__fault`, {
    data: { method: "GET", path: "/events", status: 503 },
  });
  await visit(page, chat.id, character.id);
  await expect(hint(page)).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await sendTurn(page);
  await expect(hint(page)).toBeVisible();
});
for (const width of [1440, 320])
  test(`hint fits above the composer without stealing focus at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 640 });
    const { character, chat } = await seed(page, "LOCKED");
    await visit(page, chat.id, character.id);
    await sendTurn(page);
    await catalog(page, character.id, [story]);
    await input(page).fill("Typing while progress settles");
    await page.clock.runFor(1500);
    await expect(hint(page)).toBeVisible();
    await expect(input(page)).toBeFocused();
    const bounds = (await hint(page).boundingBox())!,
      composer = await page
        .getByRole("form", { name: "Message composer", exact: true })
        .boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(composer!.y);
    for (const button of await hint(page).getByRole("button").all()) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(button).toHaveCSS("border-radius", "6px");
    }
    await page.keyboard.press("Shift+Tab");
    await expect(
      hint(page).getByRole("button", { name: "Maybe later", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(hint(page)).toHaveCount(0);
    await expect(input(page)).toBeFocused();
    await setLanguage(page, "zh-CN");
    const second = await seed(page);
    await visit(page, second.chat.id, second.character.id);
    const chinese = page.getByRole("region", {
      name: "新的角色事件已解锁",
      exact: true,
    });
    await expect(chinese).toBeVisible();
    await expect(
      chinese.getByRole("button", { name: "查看事件", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: test.info().outputPath(`event-hint-${width}.png`),
    });
  });

test("a late catalog from another character cannot offer or persist a hint", async ({
  page,
}) => {
  const first = await seed(page, "AVAILABLE", "Delayed hint chat"),
    second = await seed(page, "LOCKED", "Current locked chat");
  let release!: () => void, received!: () => void;
  const gate = new Promise<void>((resolve) => {
      release = resolve;
    }),
    requested = new Promise<void>((resolve) => {
      received = resolve;
    });
  await page.route(
    `**/resources/character-events/${first.character.id}`,
    async (route) => {
      const response = await route.fetch();
      received();
      await gate;
      try {
        await route.fulfill({ response });
      } catch {
        /* Switching aborts the old browser reader. */
      }
    },
  );
  try {
    await page.goto(`/?conversation=${first.chat.id}`);
    await requested;
    const switched = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
        `/resources/character-events/${second.character.id}`,
    );
    await conversation(page, "Current locked chat").click();
    await expect(page).toHaveURL(new RegExp(`conversation=${second.chat.id}`));
    await (await switched).finished();
    await expect(input(page)).toBeEditable();
  } finally {
    release();
  }
  await sendTurn(page);
  await page.clock.runFor(10_000);
  await expect(hint(page)).toHaveCount(0);
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("mortis:event-hints:v1") ?? "[]"),
  );
  expect(
    stored.some((identity: unknown[]) => identity[1] === first.character.id),
  ).toBe(false);
});

test("different authenticated owners keep separate suppression and private catalogs", async ({
  page,
}) => {
  const first = await seed(page);
  await visit(page, first.chat.id, first.character.id);
  await expect(hint(page)).toBeVisible();
  await hint(page)
    .getByRole("button", { name: "Maybe later", exact: true })
    .click();
  const csrf = await (await page.request.get("/auth/csrf")).json();
  await page.request.post("/auth/logout", {
    headers: { "X-CSRF-TOKEN": csrf.token },
  });
  const next = await (await page.request.get("/auth/csrf")).json();
  expect(
    (
      await page.request.post("/auth/login", {
        headers: { "X-CSRF-TOKEN": next.token },
        data: { email: "friend@example.test", password: "fixture-password" },
      })
    ).ok(),
  ).toBe(true);
  const other = await seed(page);
  await visit(page, other.chat.id, other.character.id);
  await expect(hint(page)).toBeVisible();
  expect(
    (
      await page.request.get(
        `/resources/character-events/${first.character.id}`,
      )
    ).status(),
  ).toBe(404);
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("mortis:event-hints:v1")!),
  );
  expect(new Set(stored.map((identity: unknown[]) => identity[0])).size).toBe(
    2,
  );
  expect(await mutations(page)).toEqual([]);
});
