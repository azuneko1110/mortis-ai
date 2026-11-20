import { test, expect, input, finishReply, setLanguage } from "./fixtures";
import type { Page } from "@playwright/test";
const api = "http://127.0.0.1:4199";
const authored = {
  defaultLanguage: "zh-CN",
  locales: {
    en: {
      title: "A shared practice",
      blocks: [
        { type: "narration", text: "A guitar rests beside the sheet music." },
        {
          type: "dialogue",
          speaker: "character",
          text: "Shall we practise these bars together?",
        },
      ],
      choices: {},
    },
    "zh-CN": {
      title: "一起练习",
      blocks: [
        { type: "narration", text: "吉他靠在谱子旁边。" },
        {
          type: "dialogue",
          speaker: "character",
          text: "要不要一起练习这几个小节？",
        },
      ],
      choices: {},
    },
  },
};
const story = {
  eventId: "practice",
  title: "A shared practice",
  status: "AVAILABLE",
  introduction: "The authored practice scene.",
  choices: [
    {
      id: "together",
      text: "Keep time together",
      outcomeId: "shared",
      familiarity: 1,
      trust: 1,
      stage: "ACQUAINTANCE",
      narration: "A quiet ending.",
    },
  ],
};
const card = (p: Page) =>
  p.getByRole("region", { name: "A character invitation", exact: true });
const dialog = (p: Page) =>
  p.getByRole("dialog", { name: "Character events", exact: true });
async function seed(page: Page, enabled = true) {
  const character = await (
    await page.request.post(`${api}/__seed/api/v1/characters`, {
      data: { name: "Practice companion", personality: "Calm", avatar: "moon" },
    })
  ).json();
  const path = `${api}/__seed/api/v1/characters/${character.id}/state`;
  const state = await (await page.request.get(path)).json();
  await page.request.put(path, {
    data: {
      familiarity: 10,
      trust: 10,
      stage: "STRANGER",
      mood: "NEUTRAL",
      intensity: 0,
      mode: "OFF",
      basicProgressionEnabled: false,
      naturalEventInvitationsEnabled: enabled,
      relationshipVersion: state.relationship.version,
      emotionVersion: state.emotion.version,
      settingsVersion: state.settings.version,
    },
  });
  await page.request.post(`${api}/__events`, {
    data: { characterId: character.id, events: [story] },
  });
  const invitation = {
    id: crypto.randomUUID(),
    characterId: character.id,
    eventId: story.eventId,
    definitionVersion: 1,
    epoch: 0,
    attemptId: crypto.randomUUID(),
    status: "OFFERED",
    content: authored,
    offeredAt: "2026-11-12T12:00:00Z",
    expiresAt: "2026-11-13T12:00:00Z",
  };
  await page.request.post(`${api}/__invitations`, {
    data: { characterId: character.id, invitation },
  });
  const chat = await (
    await page.request.post(`${api}/__seed/api/v1/conversations`, {
      data: { title: "Practice chat", characterId: character.id },
    })
  ).json();
  return { character, chat, invitation, path };
}
const mutations = async (p: Page) =>
  (await p.request.get(`${api}/__event-requests`)).json();
test("separate default-off preference is saved atomically in OFF mode and reset disables it", async ({
  page,
}) => {
  const { character, path } = await seed(page, false);
  await page.goto(`/characters/${character.id}/state`);
  const toggle = page.getByRole("switch", {
    name: "Enable natural event invitations",
    exact: true,
  });
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  expect(
    (await (await page.request.get(path)).json()).settings
      .naturalEventInvitationsEnabled,
  ).toBe(false);
  await page
    .getByRole("button", { name: "Save character state", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(path)).json()).settings
          .naturalEventInvitationsEnabled,
    )
    .toBe(true);
  await page.reload();
  await expect(toggle).toBeChecked();
  await expect(page.getByLabel("State evaluation mode")).toHaveValue("OFF");
  await page
    .getByRole("button", { name: "Reset character state", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm reset", exact: true })
    .click();
  await expect(toggle).not.toBeChecked();
});
test("authored invitation takes priority and only explicit accept starts the fixed server attempt", async ({
  page,
}) => {
  const { chat, invitation } = await seed(page);
  await page.goto(`/?conversation=${chat.id}`);
  await expect(card(page)).toContainText(
    "Shall we practise these bars together?",
  );
  await expect(
    page.getByRole("region", {
      name: "New character event unlocked",
      exact: true,
    }),
  ).toHaveCount(0);
  expect(await mutations(page)).toEqual([]);
  await input(page).fill("Keep my draft");
  await card(page)
    .getByRole("button", { name: "Accept invitation", exact: true })
    .click();
  await expect(dialog(page)).toContainText("The authored practice scene.");
  expect(await mutations(page)).toEqual([
    expect.objectContaining({
      action: "accept",
      invitationId: invitation.id,
      body: {},
    }),
  ]);
  await page.keyboard.press("Escape");
  await expect(input(page)).toHaveValue("Keep my draft");
  await page.reload();
  await expect(card(page)).toHaveCount(0);
  await page
    .getByRole("button", { name: "Character Events", exact: true })
    .click();
  await dialog(page)
    .getByRole("button", { name: "Continue event", exact: true })
    .click();
  await expect(dialog(page)).toContainText("The authored practice scene.");
  expect(
    await page.evaluate(() => JSON.stringify(sessionStorage)),
  ).not.toContain("Shall we practise");
});
test("durable postponement survives fresh browser storage and keeps manual access and scores", async ({
  page,
  browser,
}) => {
  const { character, chat, path } = await seed(page);
  const before = await (await page.request.get(path)).json();
  await page.goto(`/?conversation=${chat.id}`);
  await expect(card(page)).toBeVisible();
  const postpone = card(page).getByRole("button", {
    name: "Maybe later",
    exact: true,
  });
  await postpone.focus();
  await postpone.press("Enter");
  await expect(card(page)).toHaveCount(0);
  await expect(input(page)).toBeFocused();
  const next = await browser.newContext({
    baseURL: "http://127.0.0.1:4173",
    storageState: await page.context().storageState(),
  });
  try {
    const other = await next.newPage();
    await other.goto(`/?conversation=${chat.id}`);
    await other.evaluate(() => localStorage.clear());
    await other.reload();
    await expect(card(other)).toHaveCount(0);
    await other
      .getByRole("button", { name: "Character Events", exact: true })
      .click();
    await expect(
      dialog(other).getByRole("button", { name: "Start event", exact: true }),
    ).toBeEnabled();
  } finally {
    await next.close();
  }
  expect(await (await page.request.get(path)).json()).toEqual(before);
  expect(
    (await mutations(page)).map((v: { action: string }) => v.action),
  ).toEqual(["dismiss"]);
  expect(
    (
      await (
        await page.request.get(
          `${api}/__seed/api/v1/characters/${character.id}/events`,
        )
      ).json()
    )[0].status,
  ).toBe("AVAILABLE");
});
test("uncertain accept reconciles the committed fixed attempt without another start", async ({
  page,
}) => {
  const { chat, invitation } = await seed(page);
  await page.request.post(`${api}/__fault`, {
    data: {
      method: "POST",
      path: `/${invitation.id}/accept`,
      status: 503,
      afterCommit: true,
    },
  });
  await page.goto(`/?conversation=${chat.id}`);
  await card(page)
    .getByRole("button", { name: "Accept invitation", exact: true })
    .click();
  await expect(dialog(page)).toContainText("The authored practice scene.");
  await expect(
    dialog(page).getByRole("button", {
      name: "Keep time together",
      exact: true,
    }),
  ).toBeEnabled();
  expect(
    (await mutations(page)).map((v: { action: string }) => v.action),
  ).toEqual(["accept"]);
  await page.reload();
  await page
    .getByRole("button", { name: "Character Events", exact: true })
    .click();
  await dialog(page)
    .getByRole("button", { name: "Continue event", exact: true })
    .click();
  await expect(dialog(page)).toContainText("The authored practice scene.");
  expect(
    (await mutations(page)).filter(
      (v: { action: string }) => v.action === "accept",
    ),
  ).toHaveLength(1);
});
for (const width of [1440, 320])
  test(`invitation is bilingual accessible and preserves chat at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 740 });
    const { chat, character } = await seed(page, false);
    await page.goto(`/?conversation=${chat.id}`);
    await expect(card(page)).toHaveCount(0);
    // The test fixture injects server offers; backend matching and limits use real PostgreSQL tests.
    const state = await (
      await page.request.get(
        `${api}/__seed/api/v1/characters/${character.id}/state`,
      )
    ).json();
    await page.request.put(
      `${api}/__seed/api/v1/characters/${character.id}/state`,
      {
        data: {
          familiarity: 10,
          trust: 10,
          stage: "STRANGER",
          mood: "NEUTRAL",
          intensity: 0,
          mode: "OFF",
          basicProgressionEnabled: false,
          naturalEventInvitationsEnabled: true,
          relationshipVersion: state.relationship.version,
          emotionVersion: state.emotion.version,
          settingsVersion: state.settings.version,
        },
      },
    );
    await input(page).fill("We can practice guitar and rhythm together.");
    await input(page).press("Enter");
    await expect(card(page)).toHaveCount(0);
    await finishReply(page);
    await input(page).fill("My preserved draft");
    await page.clock.runFor(2500);
    await expect(card(page)).toBeVisible();
    await expect(input(page)).toBeFocused();
    const box = (await card(page).boundingBox())!,
      composer = (await page
        .getByRole("form", { name: "Message composer", exact: true })
        .boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(composer.y);
    for (const button of await card(page).getByRole("button").all()) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(button).toHaveCSS("border-radius", "6px");
    }
    await setLanguage(page, "zh-CN");
    const zh = page.getByRole("region", { name: "角色的邀请", exact: true });
    await expect(zh).toContainText("要不要一起练习这几个小节？");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: test.info().outputPath(`invitation-${width}.png`),
    });
  });

for (const language of ["en", "zh-CN"] as const)
  test(`stale postponement refreshes the offer and keeps recoverable ${language} feedback`, async ({
    page,
  }) => {
    await setLanguage(page, language);
    const { character, chat, invitation } = await seed(page);
    await page.goto(`/?conversation=${chat.id}`);
    const zh = language === "zh-CN",
      invitationCard = page.getByRole("region", {
        name: zh ? "角色的邀请" : "A character invitation",
        exact: true,
      });
    await expect(invitationCard).toContainText(
      zh
        ? "后续邀请仍受现有冷却规则限制"
        : "Future invitations follow the existing cooldowns",
    );
    await expect(
      invitationCard.getByRole("button", {
        name: zh ? "稍后再说" : "Maybe later",
        exact: true,
      }),
    ).toHaveAccessibleDescription(zh ? /冷却规则/ : /cooldowns/);
    await page.request.post(`${api}/__invitations`, {
      data: {
        characterId: character.id,
        invitation: { ...invitation, status: "EXPIRED" },
      },
    });
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().includes(`/resources/character-events/${character.id}`),
    );
    await invitationCard
      .getByRole("button", {
        name: zh ? "稍后再说" : "Maybe later",
        exact: true,
      })
      .click();
    expect((await response).status()).toBe(409);
    await expect(invitationCard).toHaveCount(0);
    await expect(page.getByRole("alert")).toContainText(
      zh ? "邀请" : "This invitation is no longer available",
    );
    await expect(page.getByRole("alert")).not.toContainText(
      zh ? "无法连接" : "Cannot connect",
    );
    expect(
      (await mutations(page)).map((v: { action: string }) => v.action),
    ).toEqual(["dismiss"]);
    await page
      .getByRole("button", {
        name: zh ? "查看事件" : "View event",
        exact: true,
      })
      .click();
    const panel = page.getByRole("dialog", {
      name: zh ? "角色事件" : "Character events",
      exact: true,
    });
    await expect(
      panel.getByRole("button", {
        name: zh ? "开始事件" : "Start event",
        exact: true,
      }),
    ).toBeEnabled();
    expect(
      (await mutations(page)).map((v: { action: string }) => v.action),
    ).toEqual(["dismiss"]);
  });

test("a genuine postponement transport failure remains a network error and preserves the draft", async ({
  page,
}) => {
  const { character, chat } = await seed(page);
  await page.goto(`/?conversation=${chat.id}`);
  await expect(card(page)).toBeVisible();
  await input(page).fill("Preserve my invitation draft");
  await page.route(
    `**/resources/character-events/${character.id}`,
    async (route) => {
      if (route.request().method() === "POST")
        await route.abort("internetdisconnected");
      else await route.continue();
    },
  );
  await card(page)
    .getByRole("button", { name: "Maybe later", exact: true })
    .click();
  await expect(card(page).getByRole("alert")).toContainText(
    "Cannot connect to the backend",
  );
  await expect(input(page)).toHaveValue("Preserve my invitation draft");
  expect(await mutations(page)).toEqual([]);
});
for (const [status, code, message] of [
  [403, "forbidden", "permission"],
  [500, "internal_test", "The request could not be completed"],
] as const)
  test(`postponement ${status} retains its error when reconciliation is unavailable`, async ({
    page,
  }) => {
    const { chat, invitation } = await seed(page);
    await page.goto(`/?conversation=${chat.id}`);
    await expect(card(page)).toBeVisible();
    await page.request.post(`${api}/__fault`, {
      data: { method: "POST", path: `/${invitation.id}/dismiss`, status, code },
    });
    await page.request.post(`${api}/__fault`, {
      data: { method: "GET", path: "/events", status: 503 },
    });
    await card(page)
      .getByRole("button", { name: "Maybe later", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText(
      new RegExp(message, "i"),
    );
    await expect(page.getByRole("alert")).not.toContainText("Cannot connect");
    expect(await mutations(page)).toEqual([]);
    await page.getByRole("button", { name: "View event", exact: true }).click();
    await expect(
      dialog(page).getByRole("button", { name: "Start event", exact: true }),
    ).toBeEnabled();
  });
