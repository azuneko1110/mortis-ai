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
const story = {
  eventId: "story-one",
  title: "A quiet moment",
  status: "AVAILABLE",
  introduction:
    "*A soft breeze.* <script>never execute</script> “Hello, traveler.”",
  choices: [
    {
      id: "together",
      text: "Sit together",
      outcomeId: "shared",
      familiarity: 2,
      trust: 1,
      stage: "ACQUAINTANCE",
      narration: "You share a peaceful moment.",
    },
    {
      id: "listen",
      text: "Listen quietly",
      outcomeId: "quiet",
      familiarity: 1,
      trust: 2,
      stage: "ACQUAINTANCE",
      narration: "A comfortable silence settles.",
    },
  ],
};
async function setup(page: Page, events: unknown[] = [story]) {
  const character = await (
    await page.request.post(`${api}/__seed/api/v1/characters`, {
      data: { name: "Event companion", personality: "Calm", avatar: "moon" },
    })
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
        mode: "MANUAL",
        relationshipVersion: 0,
        emotionVersion: 0,
        settingsVersion: 0,
      },
    },
  );
  await page.request.post(`${api}/__events`, {
    data: { characterId: character.id, events },
  });
  const conversation = await (
    await page.request.post(`${api}/__seed/api/v1/conversations`, {
      data: { title: "Event chat", characterId: character.id },
    })
  ).json();
  await page.goto(`/?conversation=${conversation.id}`);
  return { character, conversation };
}
const entry = (page: Page) =>
  page.getByRole("button", { name: "Character Events", exact: true });
const panel = (page: Page) =>
  page.getByRole("dialog", { name: "Character events", exact: true });
async function open(page: Page) {
  await entry(page).click();
  await expect(
    panel(page).getByText("Current relationship", { exact: true }),
  ).toBeVisible();
}
async function start(page: Page) {
  await open(page);
  await panel(page)
    .getByRole("button", { name: "Start event", exact: true })
    .click();
  await expect(
    panel(page).getByRole("group", { name: "Event choices" }),
  ).toBeVisible();
  await expect(
    panel(page)
      .getByRole("group", { name: "Event choices" })
      .getByRole("button")
      .first(),
  ).toBeEnabled();
}
const requests = (page: Page) =>
  page.request
    .get(`${api}/__event-requests`)
    .then((response) => response.json());

test("entry only appears for character chat; empty catalog and Escape restore focus", async ({
  page,
}) => {
  await expect(entry(page)).toHaveCount(0);
  const free = await (
    await page.request.post(`${api}/__seed/api/v1/conversations`, {
      data: { title: "No character", characterId: null },
    })
  ).json();
  await page.goto(`/?conversation=${free.id}`);
  await expect(entry(page)).toHaveCount(0);
  await setup(page, []);
  await expect(entry(page).locator(".character-event-badge")).toHaveCount(0);
  await open(page);
  await expect(
    panel(page).getByText(
      "No character events are currently assigned to this character.",
    ),
  ).toBeVisible();
  await expect(panel(page).getByRole("alert")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(entry(page)).toBeFocused();
});
test("a locked story has a quiet badge and the entry still opens with the keyboard", async ({
  page,
}) => {
  await setup(page, [{ ...story, status: "LOCKED" }]);
  await expect(entry(page)).toHaveAccessibleDescription("Locked");
  await expect(entry(page).locator(".character-event-badge")).toBeVisible();
  await entry(page).focus();
  await page.keyboard.press("Enter");
  await expect(
    panel(page).getByRole("heading", { name: story.title }),
  ).toBeVisible();
});
test("locked content stays private; scenes preserve literal authored text and button design", async ({
  page,
}) => {
  await setup(page, [
    { ...story, eventId: "locked", title: "Later story", status: "LOCKED" },
    story,
  ]);
  await expect(entry(page)).toHaveAccessibleDescription("Available");
  await expect(entry(page).locator(".character-event-badge")).toHaveText("!");
  await open(page);
  const locked = panel(page)
    .getByRole("listitem")
    .filter({ hasText: "Later story" });
  await expect(locked).toContainText("Locked");
  await expect(locked.getByRole("button")).toHaveCount(0);
  await expect(panel(page).getByText(story.introduction)).toHaveCount(0);
  await panel(page)
    .getByRole("button", { name: "Start event", exact: true })
    .click();
  await expect(
    panel(page).getByText(story.introduction, { exact: true }),
  ).toBeVisible();
  await expect(panel(page).locator("script")).toHaveCount(0);
  await expect(
    panel(page).getByRole("button", { name: "Sit together", exact: true }),
  ).toHaveCSS("border-radius", "6px");
});
test("completion refreshes relationship and list without persisting or generating chat content", async ({
  page,
}) => {
  const { conversation } = await setup(page);
  await start(page);
  await panel(page)
    .getByRole("button", { name: "Sit together", exact: true })
    .click();
  await expect(
    panel(page).getByRole("region", { name: "Event result" }),
  ).toContainText("You share a peaceful moment.");
  await expect(
    panel(page).getByRole("region", { name: "Current relationship" }),
  ).toContainText("Acquaintance");
  await expect(
    panel(page).getByRole("region", { name: "Current relationship" }),
  ).toContainText("Familiarity: 12 · Trust: 11");
  await panel(page).getByRole("button", { name: "Back to events" }).click();
  await expect(
    panel(page).getByRole("button", { name: "Start event", exact: true }),
  ).toHaveCount(0);
  await panel(page).getByRole("button", { name: "View result" }).click();
  await expect(
    panel(page).getByRole("region", { name: "Event result" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(entry(page)).toHaveAccessibleDescription("Completed");
  expect(
    await (
      await page.request.get(
        `${api}/__seed/api/v1/conversations/${conversation.id}/messages`,
      )
    ).json(),
  ).toEqual([]);
  expect(
    (await (await page.request.get(`${api}/__generation-stats`)).json()).starts,
  ).toBe(0);
});
test("rapid competing clicks submit one choice identity without reward or stage fields", async ({
  page,
}) => {
  await setup(page);
  await start(page);
  await page.request.post(`${api}/__fault`, {
    data: { method: "POST", path: "/choices", delay: 500 },
  });
  await panel(page)
    .getByRole("group", { name: "Event choices" })
    .evaluate((element) => {
      const buttons = element.querySelectorAll<HTMLButtonElement>("button");
      buttons[0].click();
      buttons[1].click();
      buttons[0].click();
    });
  await expect(
    panel(page).getByRole("button", { name: /Listen quietly/ }),
  ).toBeDisabled();
  await expect(
    panel(page).getByRole("region", { name: "Event result" }),
  ).toBeVisible();
  const writes = (await requests(page)).filter(
    (r: { action: string }) => r.action === "choices",
  );
  expect(writes).toHaveLength(1);
  expect(Object.keys(writes[0].body).sort()).toEqual([
    "attemptId",
    "choiceId",
    "definitionVersion",
    "epoch",
  ]);
});
for (const committed of [false, true]) {
  test(`uncertain ${committed ? "committed" : "uncommitted"} choice retains identity across reload`, async ({
    page,
  }) => {
    await setup(page);
    await start(page);
    const submitted: unknown[] = [];
    page.on("request", (request) => {
      if (
        request.url().includes("/resources/character-events/") &&
        request.method() === "POST"
      )
        submitted.push(request.postDataJSON());
    });
    await page.request.post(`${api}/__fault`, {
      data: {
        method: "POST",
        path: "/choices",
        status: 503,
        afterCommit: committed,
      },
    });
    await page.request.post(`${api}/__fault`, {
      data: { method: "GET", path: "/story-one", status: 503 },
    });
    await panel(page)
      .getByRole("button", { name: "Sit together", exact: true })
      .click();
    await expect(
      panel(page).getByRole("button", { name: "Check and retry request" }),
    ).toBeVisible();
    await expect(
      panel(page).getByRole("button", { name: /Listen quietly/ }),
    ).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(entry(page)).toBeFocused();
    await page.reload();
    await open(page);
    if (!committed) {
      await expect(
        panel(page).getByRole("button", { name: /Listen quietly/ }),
      ).toBeDisabled();
      await panel(page)
        .getByRole("button", { name: "Check and retry request" })
        .click();
      await expect(
        panel(page).getByRole("region", { name: "Event result" }),
      ).toBeVisible();
      expect(submitted).toHaveLength(2);
      expect(submitted[1]).toEqual(submitted[0]);
    } else {
      await expect(
        panel(page).getByRole("region", { name: "Event result" }),
      ).toBeVisible();
      expect(submitted).toHaveLength(1);
    }
    await expect(
      panel(page).getByRole("region", { name: "Current relationship" }),
    ).toContainText("Familiarity: 12 · Trust: 11");
  });
}
test("uncertain start reuses its UUID rather than opening a replacement attempt", async ({
  page,
}) => {
  await setup(page);
  await open(page);
  const writes: unknown[] = [];
  let failed = false,
    blocked = false;
  await page.route("**/resources/character-events/**", async (route) => {
    const request = route.request();
    if (request.method() === "POST" && !failed) {
      failed = true;
      writes.push(request.postDataJSON());
      await route.abort();
      return;
    }
    if (request.method() === "POST") writes.push(request.postDataJSON());
    if (
      failed &&
      request.method() === "GET" &&
      request.url().includes("eventId=") &&
      !blocked
    ) {
      blocked = true;
      await route.abort();
      return;
    }
    await route.continue();
  });
  await panel(page)
    .getByRole("button", { name: "Start event", exact: true })
    .click();
  await expect(
    panel(page).getByRole("button", { name: "Check and retry request" }),
  ).toBeVisible();
  await panel(page)
    .getByRole("button", { name: "Check and retry request" })
    .click();
  await expect(
    panel(page).getByRole("group", { name: "Event choices" }),
  ).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual(writes[0]);
});
test("active events survive conversation deletion and resume on another conversation and reload", async ({
  page,
}) => {
  const { character, conversation } = await setup(page);
  await start(page);
  await page.keyboard.press("Escape");
  const second = await (
    await page.request.post(`${api}/__seed/api/v1/conversations`, {
      data: { title: "Second chat", characterId: character.id },
    })
  ).json();
  await page.request.delete(
    `${api}/__seed/api/v1/conversations/${conversation.id}`,
  );
  await page.goto(`/?conversation=${second.id}`);
  await open(page);
  await panel(page).getByRole("button", { name: "Continue event" }).click();
  await expect(
    panel(page).getByRole("group", { name: "Event choices" }),
  ).toBeVisible();
  await page.reload();
  await open(page);
  await panel(page).getByRole("button", { name: "Continue event" }).click();
  expect(
    (await requests(page)).filter(
      (r: { action: string }) => r.action === "start",
    ),
  ).toHaveLength(1);
});
test("reset invalidates the current choice and never silently starts a replacement", async ({
  page,
}) => {
  const { character } = await setup(page);
  await start(page);
  const current = await (
    await page.request.get(
      `${api}/__seed/api/v1/characters/${character.id}/state`,
    )
  ).json();
  await page.request.post(
    `${api}/__seed/api/v1/characters/${character.id}/state/reset`,
    {
      data: {
        relationshipVersion: current.relationship.version,
        emotionVersion: current.emotion.version,
        settingsVersion: current.settings.version,
      },
    },
  );
  await panel(page)
    .getByRole("button", { name: "Sit together", exact: true })
    .click();
  await expect(panel(page).getByRole("alert")).toContainText(
    "invalidated by a state reset",
  );
  await expect(
    panel(page).getByRole("group", { name: "Event choices" }),
  ).toHaveCount(0);
  await expect(
    panel(page).getByRole("region", { name: "Event result" }),
  ).toHaveCount(0);
  expect(
    (await requests(page)).filter(
      (r: { action: string }) => r.action === "start",
    ),
  ).toHaveLength(1);
});
test("switching characters never reuses another character scene or progress", async ({
  page,
}) => {
  const first = await setup(page);
  await start(page);
  await page.keyboard.press("Escape");
  await setup(page, [
    { ...story, eventId: "second-story", title: "Another companion story" },
  ]);
  await open(page);
  await expect(
    panel(page).getByRole("heading", { name: story.title, exact: true }),
  ).toHaveCount(0);
  await expect(
    panel(page).getByText("Another companion story", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto(`/?conversation=${first.conversation.id}`);
  await open(page);
  await expect(
    panel(page).getByRole("button", { name: "Continue event" }),
  ).toBeVisible();
  await expect(
    panel(page).getByText("Another companion story", { exact: true }),
  ).toHaveCount(0);
});
for (const [status, code, message] of [
  [403, "forbidden", "permission"],
  [404, "event_not_found", "no longer available"],
  [409, "event_definition_mismatch", "definition changed"],
] as const) {
  test(`safe feedback for ${code}`, async ({ page }) => {
    await setup(page);
    // Fault the dialog's explicit read after the initial discovery read settles.
    await expect(
      page.getByRole("region", {
        name: "New character event unlocked",
        exact: true,
      }),
    ).toBeVisible();
    await page.request.post(`${api}/__fault`, {
      data: { method: "GET", path: "/events", status, code },
    });
    await entry(page).click();
    await expect(panel(page).getByRole("alert").first()).toContainText(
      new RegExp(message, "i"),
    );
    await expect(
      panel(page).getByText(
        "No character events are currently assigned to this character.",
      ),
    ).toHaveCount(0);
  });
}
for (const width of [1440, 320]) {
  test(`keyboard focus, localization and ordinary chat at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 740 });
    await setup(page);
    await expect(entry(page)).toHaveAttribute("title", "Character Events");
    await expect(entry(page)).toHaveCSS("width", "44px");
    await expect(entry(page)).toHaveCSS("height", "44px");
    await expect(entry(page)).toBeInViewport();
    await start(page);
    await expect(panel(page)).toBeInViewport();
    await page.screenshot({
      path: test.info().outputPath(`character-events-${width}.png`),
    });
    expect(
      await panel(page).evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    await panel(page)
      .getByRole("button", { name: "Close character events" })
      .focus();
    await page.keyboard.press("Shift+Tab");
    await expect(
      panel(page).getByRole("button", { name: "Listen quietly", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(entry(page)).toBeFocused();
    await expect(entry(page)).toHaveAccessibleDescription("In progress");
    await input(page).fill("Ordinary chat still works");
    await input(page).press("Enter");
    await finishReply(page);
    await expect(assistantMessages(page)).toHaveCount(1);
    await setLanguage(page, "zh-CN");
    await page.getByRole("button", { name: "角色事件", exact: true }).click();
    const translated = page.getByRole("dialog", {
      name: "角色事件",
      exact: true,
    });
    await expect(
      translated.getByRole("button", { name: "继续事件" }),
    ).toBeVisible();
    await translated.getByRole("button", { name: "继续事件" }).click();
    await expect(
      translated.getByText(story.introduction, { exact: true }),
    ).toBeVisible();
    await expect(
      translated.getByRole("button", { name: "Sit together", exact: true }),
    ).toBeVisible();
  });
}

test("resource actions reject forged payloads and require CSRF and character ownership", async ({
  page,
}) => {
  const { character } = await setup(page);
  const path = `/resources/character-events/${character.id}`;
  const { token } = await (await page.request.get("/auth/csrf")).json();
  const body = {
    eventId: story.eventId,
    definitionVersion: 1,
    epoch: 0,
    attemptId: crypto.randomUUID(),
  };
  expect((await page.request.post(path, { data: body })).status()).toBe(403);
  for (const extra of [
    { familiarityDelta: 100 },
    { stage: "CLOSE" },
    { outcomeId: "shared" },
  ]) {
    expect(
      (
        await page.request.post(path, {
          headers: { "X-CSRF-TOKEN": token },
          data: { ...body, ...extra },
        })
      ).status(),
    ).toBe(400);
  }
  expect(await requests(page)).toEqual([]);
  await page.request.post("/auth/logout", {
    headers: { "X-CSRF-TOKEN": token },
  });
  const next = await (await page.request.get("/auth/csrf")).json();
  await page.request.post("/auth/login", {
    headers: { "X-CSRF-TOKEN": next.token },
    data: { email: "friend@example.test", password: "fixture-password" },
  });
  expect((await page.request.get(path)).status()).toBe(404);
});

test("failed relationship refresh preserves the committed result and offers a safe refresh", async ({
  page,
}) => {
  await setup(page);
  await start(page);
  await page.request.post(`${api}/__fault`, {
    data: { method: "GET", path: "/state", status: 503 },
  });
  await panel(page)
    .getByRole("button", { name: "Sit together", exact: true })
    .click();
  await expect(
    panel(page).getByRole("region", { name: "Event result" }),
  ).toBeVisible();
  await expect(panel(page).getByRole("alert")).toBeVisible();
  await panel(page)
    .getByRole("button", { name: "Refresh events and state" })
    .click();
  await expect(
    panel(page).getByRole("region", { name: "Current relationship" }),
  ).toContainText("Familiarity: 12 · Trust: 11");
  expect(
    (await requests(page)).filter(
      (r: { action: string }) => r.action === "choices",
    ),
  ).toHaveLength(1);
});

test("closing a pending scene and switching characters cannot leak its eventual response", async ({
  page,
}) => {
  await setup(page);
  await start(page);
  await page.request.post(`${api}/__fault`, {
    data: { method: "POST", path: "/choices", delay: 700 },
  });
  await panel(page)
    .getByRole("button", { name: "Sit together", exact: true })
    .click();
  await page.keyboard.press("Escape");
  await setup(page, [
    { ...story, eventId: "other-story", title: "Second character event" },
  ]);
  await open(page);
  await expect(
    panel(page).getByText("Second character event", { exact: true }),
  ).toBeVisible();
  await expect(
    panel(page).getByRole("region", { name: "Event result" }),
  ).toHaveCount(0);
  await expect(
    panel(page).getByRole("button", { name: "Start event", exact: true }),
  ).toBeEnabled();
});

test("queued event dialog close preserves focus deliberately moved to the composer", async ({
  page,
}) => {
  await setup(page);
  await start(page);
  await panel(page).evaluate(
    (element, composer) =>
      new Promise<void>((resolve) => {
        element.addEventListener("close", () => resolve(), { once: true });
        (element as HTMLDialogElement).close();
        composer?.focus();
      }),
    await input(page).elementHandle(),
  );
  await expect(panel(page)).not.toBeVisible();
  await expect(input(page)).toBeFocused();
});

test("a cached Continue action cannot become a new start after an external reset", async ({
  page,
}) => {
  const { character } = await setup(page);
  await start(page);
  await page.keyboard.press("Escape");
  await open(page);
  await expect(
    panel(page).getByRole("button", { name: "Continue event" }),
  ).toBeVisible();
  const current = await (
    await page.request.get(
      `${api}/__seed/api/v1/characters/${character.id}/state`,
    )
  ).json();
  await page.request.post(
    `${api}/__seed/api/v1/characters/${character.id}/state/reset`,
    {
      data: {
        relationshipVersion: current.relationship.version,
        emotionVersion: current.emotion.version,
        settingsVersion: current.settings.version,
      },
    },
  );
  await panel(page).getByRole("button", { name: "Continue event" }).click();
  await expect(panel(page).getByRole("alert")).toContainText(
    "invalidated by a state reset",
  );
  await expect(
    panel(page).getByRole("group", { name: "Event choices" }),
  ).toHaveCount(0);
  expect(
    (await requests(page)).filter(
      (r: { action: string }) => r.action === "start",
    ),
  ).toHaveLength(1);
});

for (const width of [1440, 320]) {
  test(`structured authored narration dialogue and outcomes preserve language safety and layout at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 740 });
    const unsafe = '<img src=x onerror="window.EVENT_ATTACK=1">';
    const content = {
      defaultLanguage: "zh-CN",
      locales: {
        en: {
          title: "Practice together",
          blocks: [
            { type: "narration", text: "A quiet pause.\n\nThe music stops." },
            {
              type: "dialogue",
              speaker: "character",
              text: `Try again? ${unsafe}`,
            },
            { type: "narration", text: "They wait for the beat." },
            {
              type: "dialogue",
              speaker: "character",
              text: "We can take our time. ".repeat(70),
            },
          ],
          choices: { together: "Stay in rhythm", listen: "Listen" },
        },
        "zh-CN": {
          title: "一起练习",
          blocks: [
            { type: "narration", text: "乐声停了下来。\n\n对方翻开谱子。" },
            {
              type: "dialogue",
              speaker: "character",
              text: "再来一次吗？".repeat(70),
            },
          ],
          choices: { together: "一起数拍", listen: "听一听" },
        },
      },
    };
    const outcome = {
      defaultLanguage: "zh-CN",
      locales: {
        en: {
          title: "Practice together",
          blocks: [
            { type: "narration", text: "The last chord fades." },
            {
              type: "dialogue",
              speaker: "character",
              text: "That felt steadier.",
            },
          ],
          choices: {},
        },
        "zh-CN": {
          title: "一起练习",
          blocks: [
            { type: "narration", text: "最后一个和弦落下。" },
            {
              type: "dialogue",
              speaker: "character",
              text: "比刚才顺一点了。",
            },
          ],
          choices: {},
        },
      },
    };
    const { conversation } = await setup(page, [
      {
        ...story,
        content,
        choices: story.choices.map((choice) => ({
          ...choice,
          content: outcome,
        })),
      },
    ]);
    await start(page);
    const blocks = panel(page).locator(
      ".character-narration, .character-bubble",
    );
    await expect(blocks).toHaveCount(4);
    expect(
      await blocks.evaluateAll((elements) =>
        elements.map((element) =>
          element.classList.contains("character-bubble"),
        ),
      ),
    ).toEqual([false, true, false, true]);
    await expect(blocks.nth(1)).toHaveText(`Try again? ${unsafe}`);
    await expect(blocks.nth(1)).toHaveCSS(
      "background-color",
      "rgb(127, 104, 187)",
    );
    await expect(blocks.nth(1)).toHaveCSS("color", "rgb(255, 255, 255)");
    await expect(blocks.nth(1)).toHaveCSS("border-radius", "10px");
    await expect(blocks.nth(0)).toHaveCSS("font-style", "italic");
    await expect(panel(page).locator("img,script")).toHaveCount(0);
    expect(await page.evaluate(() => "EVENT_ATTACK" in window)).toBe(false);
    expect(
      await panel(page).evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    const button = panel(page).getByRole("button", {
      name: "Stay in rhythm",
      exact: true,
    });
    await expect(button).toHaveCSS("border-radius", "6px");
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await panel(page)
      .getByRole("button", { name: "Close character events" })
      .focus();
    await page.keyboard.press("Shift+Tab");
    await expect(
      panel(page).getByRole("button", { name: "Listen", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(entry(page)).toBeFocused();
    await setLanguage(page, "zh-CN");
    await page.getByRole("button", { name: "角色事件", exact: true }).click();
    const translated = page.getByRole("dialog", {
      name: "角色事件",
      exact: true,
    });
    await translated
      .getByRole("button", { name: "继续事件", exact: true })
      .click();
    await expect(
      translated.getByRole("heading", { name: "一起练习", exact: true }),
    ).toBeVisible();
    await expect(translated.locator(".character-bubble")).toHaveText(
      "再来一次吗？".repeat(70),
    );
    await expect(
      translated.getByText("A quiet pause.", { exact: false }),
    ).toHaveCount(0);
    expect(
      await translated.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: test.info().outputPath(`structured-event-${width}.png`),
    });
    await translated
      .getByRole("button", { name: "一起数拍", exact: true })
      .click();
    await expect(
      translated.getByRole("region", { name: "事件结果" }),
    ).toContainText("最后一个和弦落下。");
    await expect(
      translated
        .getByRole("region", { name: "事件结果" })
        .locator(".character-bubble"),
    ).toHaveText("比刚才顺一点了。");
    expect(
      await (
        await page.request.get(
          `${api}/__seed/api/v1/conversations/${conversation.id}/messages`,
        )
      ).json(),
    ).toEqual([]);
    expect(
      (await (await page.request.get(`${api}/__generation-stats`)).json())
        .starts,
    ).toBe(0);
  });
}
