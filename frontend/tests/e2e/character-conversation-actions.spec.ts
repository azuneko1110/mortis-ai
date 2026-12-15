import {
  test,
  expect,
  input,
  userMessages,
  assistantMessages,
  send,
  setLanguage,
  expectVisibleFocus,
  typingIndicator,
} from "./fixtures";
import type { Page } from "@playwright/test";
const fixture = "http://127.0.0.1:4199";
const api = `${fixture}/__seed/api/v1`;
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
async function seedCharacter(page: Page, name = "Luna") {
  return (
    await page.request.post(`${api}/characters`, {
      data: {
        name,
        avatar: "moon",
        description: "A companion",
        systemPrompt: "Last rule",
      },
    })
  ).json();
}
async function seedConversation(
  page: Page,
  characterId: string,
  title: string,
) {
  return (
    await page.request.post(`${api}/conversations`, {
      data: { characterId, title },
    })
  ).json();
}
async function saved(page: Page) {
  return (await page.request.get(`${api}/conversations`)).json();
}

test("typing indicator follows the active character and language while replies are pending", async ({
  page,
}) => {
  const kanade = await seedCharacter(page, "Kanade");
  const sou = await seedCharacter(page, "奏");
  const first = await seedConversation(page, kanade.id, "First chat");
  const second = await seedConversation(page, sou.id, "Second chat");
  await page.goto(`/?conversation=${first.id}`);
  const status = typingIndicator(page);
  await input(page).fill("Hello");
  await input(page).press("Enter");
  await expect(status).toHaveText("Kanade is typing…");

  await button(page, second.title).click();
  await expect(status).toHaveCount(0);
  await setLanguage(page, "zh-CN");
  const composer = page.getByRole("textbox", { name: "你的消息", exact: true });
  await composer.fill("你好");
  await composer.press("Enter");
  await expect(status).toHaveText("奏正在输入…");

  await button(page, first.title).click();
  await expect(status).toHaveText("Kanade正在输入…");
});

test("typing indicator uses the assistant label when the associated character is unavailable", async ({
  page,
}) => {
  const chat = await seedConversation(page, crypto.randomUUID(), "Old chat");
  await page.goto(`/?conversation=${chat.id}`);
  await setLanguage(page, "zh-CN");
  const composer = page.getByRole("textbox", { name: "你的消息", exact: true });
  await composer.fill("你好");
  await composer.press("Enter");
  await expect(typingIndicator(page)).toHaveText("助手正在输入…");
});

test("a long character name fits the typing indicator at mobile width", async ({
  page,
}) => {
  const name = "K".repeat(80);
  const character = await seedCharacter(page, name);
  const chat = await seedConversation(page, character.id, "Mobile chat");
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(`/?conversation=${chat.id}`);
  await input(page).fill("Hello");
  await input(page).press("Enter");
  const status = typingIndicator(page);
  await expect(status).toHaveText(`${name} is typing…`);
  expect(await status.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
});

for (const width of [1440, 320]) {
  for (const surface of ["library", "detail"]) {
    test(`${surface} actions at ${width}px: start, continue latest activity, new, and deletion`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 700 });
      const character = await seedCharacter(page);
      const path =
        surface === "library" ? "/characters" : `/characters/${character.id}`;
      await page.goto(path);
      await expect(button(page, "Start Chat")).toBeVisible();
      await expect(button(page, "Continue Conversation")).toHaveCount(0);
      await expect(button(page, "New Conversation")).toHaveCount(0);
      await button(page, "Start Chat").evaluate((el: HTMLButtonElement) => {
        el.click();
        el.click();
      });
      await expect(page).toHaveURL(/\/?conversation=/);
      await expect.poll(async () => (await saved(page)).length).toBe(1);
      const [first] = await saved(page);
      await page.goto(path);
      await expect(button(page, "Continue Conversation")).toBeVisible();
      await expect(button(page, "Start Chat")).toHaveCount(0);
      await button(page, "Continue Conversation").click();
      await expect(page).toHaveURL(`/?conversation=${first.id}`);
      expect(await saved(page)).toHaveLength(1);
      await page.goto(path);
      await button(page, "New Conversation").evaluate(
        (el: HTMLButtonElement) => {
          el.click();
          el.click();
        },
      );
      await expect.poll(async () => (await saved(page)).length).toBe(2);
      await expect(page).not.toHaveURL(`/?conversation=${first.id}`);
      // Activity on an older conversation must outrank a newer creation.
      await page.request.post(`${api}/conversations/${first.id}/messages`, {
        data: { role: "USER", content: "Existing history is preserved" },
      });
      const other = await seedCharacter(page, "Sol");
      await seedConversation(page, other.id, "Another character's newer chat");
      await page.goto(path);
      const scope =
        surface === "library"
          ? page.getByRole("listitem").filter({
              has: page.getByRole("link", { name: "Luna", exact: true }),
            })
          : page.locator(".character-detail-start");
      const resume = scope.getByRole("button", {
        name: "Continue Conversation",
        exact: true,
      });
      const fresh = scope.getByRole("button", {
        name: "New Conversation",
        exact: true,
      });
      if (surface === "library") await resume.scrollIntoViewIfNeeded();
      await expect(resume).toBeInViewport();
      await expect(fresh).toBeInViewport();
      await page.keyboard.press("Tab");
      await fresh.focus();
      await expectVisibleFocus(fresh);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      if (surface === "detail") {
        const a = (await resume.boundingBox())!,
          b = (await fresh.boundingBox())!;
        expect(
          a.x + a.width <= b.x ||
            b.x + b.width <= a.x ||
            a.y + a.height <= b.y ||
            b.y + b.height <= a.y,
        ).toBe(true);
        await page.locator(".character-detail-scroll").evaluate((el) => {
          el.scrollTop = el.scrollHeight;
        });
        await expect(resume).toBeInViewport();
        await expect(fresh).toBeInViewport();
      }
      await resume.click();
      await expect(page).toHaveURL(`/?conversation=${first.id}`);
      await expect(userMessages(page)).toContainText(
        "Existing history is preserved",
      );
      expect(await saved(page)).toHaveLength(3);
      await page.request.delete(`${api}/conversations/${first.id}`);
      const [remaining] = (await saved(page)).filter(
        (c: { characterId: string }) => c.characterId === character.id,
      );
      await page.goto(path);
      await scope
        .getByRole("button", { name: "Continue Conversation", exact: true })
        .click();
      await expect(page).toHaveURL(`/?conversation=${remaining.id}`);
      await page.request.delete(`${api}/conversations/${remaining.id}`);
      await page.goto(path);
      await expect(
        scope.getByRole("button", { name: "Start Chat", exact: true }),
      ).toBeVisible();
      await expect(
        scope.getByRole("button", { name: "New Conversation", exact: true }),
      ).toHaveCount(0);
    });
  }
}

test("availability failure is recoverable and never offers Start as a fallback", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const character = await seedCharacter(page);
  await seedConversation(page, character.id, "Existing chat");
  await page.request.post(`${fixture}/__fault`, {
    data: {
      path: "/api/v1/navigation/conversations",
      method: "GET",
      status: 503,
    },
  });
  await page.goto(`/characters/${character.id}`);
  const footer = page.locator(".character-detail-start");
  await expect(footer.getByRole("alert")).toBeVisible();
  await expect(button(page, "Start Chat")).toHaveCount(0);
  await expect(button(page, "New Conversation")).toHaveCount(0);
  await footer.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(button(page, "Continue Conversation")).toBeEnabled();
  expect(await saved(page)).toHaveLength(1);
});

test("loading availability blocks actions until the shared loader finishes", async ({
  page,
}) => {
  const character = await seedCharacter(page);
  await seedConversation(page, character.id, "Existing chat");
  await page.goto(`/characters/${character.id}`);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/characters.data*", async (route) => {
    await pending;
    await route.continue();
  });
  await page
    .getByRole("link", { name: "Back to Character Library", exact: true })
    .click();
  try {
    await expect(button(page, "Continue Conversation")).toBeDisabled();
    await expect(button(page, "New Conversation")).toBeDisabled();
    await expect(button(page, "Start Chat")).toHaveCount(0);
    expect(await saved(page)).toHaveLength(1);
  } finally {
    release();
  }
  await expect(page).toHaveURL("/characters");
  await expect(button(page, "Continue Conversation")).toBeEnabled();
});

test("stale Continue reports missing history without creating a replacement", async ({
  page,
}) => {
  const character = await seedCharacter(page);
  const existing = await seedConversation(page, character.id, "Deleted chat");
  await page.goto(`/characters/${character.id}`);
  await page.request.delete(`${api}/conversations/${existing.id}`);
  await button(page, "Continue Conversation").click();
  await expect(page).toHaveURL(`/?conversation=${existing.id}`);
  await expect(page.getByRole("alert")).toBeVisible();
  expect(await saved(page)).toHaveLength(0);
});

test("Chinese actions are localized", async ({ page }) => {
  const character = await seedCharacter(page);
  await seedConversation(page, character.id, "Existing chat");
  await page.goto(`/characters/${character.id}`);
  await setLanguage(page, "zh-CN");
  await expect(button(page, "继续对话")).toBeVisible();
  await expect(
    page
      .locator(".character-detail-start")
      .getByRole("button", { name: "新建对话", exact: true }),
  ).toBeVisible();
  await expect(button(page, "开始对话")).toHaveCount(0);
});

test("another account's conversations cannot supply Continue", async ({
  page,
  browser,
}) => {
  const character = await seedCharacter(page);
  const friend = await browser.newContext({ baseURL: "http://127.0.0.1:4173" });
  try {
    const { token } = await (await friend.request.get("/auth/csrf")).json();
    const login = await friend.request.post("/auth/login", {
      headers: { "X-CSRF-TOKEN": token },
      data: { email: "friend@example.test", password: "fixture-password" },
    });
    expect(login.ok()).toBe(true);
    const { token: friendToken } = await (
      await friend.request.get("/auth/csrf")
    ).json();
    // The fixture permits a foreign character reference to stress owner scoping.
    // The real backend additionally rejects that reference on creation.
    const response = await friend.request.post("/resources/mutations", {
      headers: { "X-CSRF-TOKEN": friendToken },
      data: {
        operation: "conversation.create",
        title: "Private friend chat",
        characterId: character.id,
      },
    });
    expect(response.ok()).toBe(true);
    await page.goto(`/characters/${character.id}`);
    await expect(button(page, "Start Chat")).toBeVisible();
    await expect(button(page, "Continue Conversation")).toHaveCount(0);
    await expect(
      page.getByText("Private friend chat", { exact: true }),
    ).toHaveCount(0);
  } finally {
    await friend.close();
  }
});

test("failed New preserves existing history and retry creates one separate chat", async ({
  page,
}) => {
  const character = await seedCharacter(page);
  const existing = await seedConversation(page, character.id, "Original chat");
  await page.goto(`/characters/${character.id}`);
  await page.request.post(`${fixture}/__fault`, {
    data: { path: "/api/v1/conversations", method: "POST", status: 503 },
  });
  await button(page, "New Conversation").click();
  await expect(
    page.locator(".character-detail-start").getByRole("alert"),
  ).toBeVisible();
  expect(await saved(page)).toEqual([existing]);
  await expect(button(page, "Continue Conversation")).toBeEnabled();
  await button(page, "New Conversation").click();
  await expect(page).toHaveURL(/conversation=/);
  const result = await saved(page);
  expect(result).toHaveLength(2);
  expect(result).toContainEqual(existing);
});

for (const language of ["en", "zh-CN"] as const) {
  test(`complete reset requires confirmation and reconciles a pending chat in ${language}`, async ({
    page,
  }) => {
    const character = await seedCharacter(page);
    const old = await seedConversation(page, character.id, "Old conversation");
    await page.goto(`/?conversation=${old.id}`);
    await input(page).fill("Waiting for the old response");
    await input(page).press("Enter");
    await expect(typingIndicator(page)).toHaveText("Luna is typing…");
    // Keep the same provider mounted while navigating away from the pending stream.
    await page
      .getByRole("link", { name: "Characters", exact: true })
      .first()
      .click();
    await page.getByRole("link", { name: "Luna", exact: true }).click();
    await expect(page).toHaveURL(`/characters/${character.id}`);
    if (language === "zh-CN") await setLanguage(page, language);
    const cn = language === "zh-CN";
    await page
      .locator(
        cn
          ? 'summary[aria-label="更多角色操作"]'
          : 'summary[aria-label="More character actions"]',
      )
      .click();
    const otherTab = await page.context().newPage();
    await otherTab.goto(`/?conversation=${old.id}`);
    await expect(
      otherTab.getByText("Waiting for the old response", { exact: true }),
    ).toBeVisible();
    const label = cn ? "彻底重置角色" : "Completely reset character";
    const trigger = button(page, label);
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: label });
    await expect(dialog).toContainText("Luna");
    await expect(dialog).toContainText(cn ? "1 个对话" : "Conversations: 1");
    await dialog.getByRole("button", { name: cn ? "取消" : "Cancel" }).click();
    expect(await saved(page)).toHaveLength(1);
    await trigger.click();
    const confirm = dialog.getByRole("button", { name: label });
    await page.request.post(`${fixture}/__fault`, {
      data: {
        path: `/api/v1/characters/${character.id}/reset`,
        method: "POST",
        status: 503,
      },
    });
    await confirm.click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    expect(await saved(page)).toHaveLength(1);
    let submissions = 0;
    page.on("request", (request) => {
      if (
        request.url().endsWith("/resources/mutations") &&
        request.postDataJSON()?.operation === "character.reset"
      )
        submissions++;
    });
    await confirm.evaluate((el: HTMLButtonElement) => {
      el.click();
      el.click();
    });
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("status")).toContainText(
      cn ? "角色已彻底重置" : "Character reset successfully",
    );
    await expect(otherTab).toHaveURL(`/characters/${character.id}`);
    await expect(
      otherTab.getByText("Waiting for the old response", { exact: true }),
    ).toHaveCount(0);
    await otherTab.close();
    expect(submissions).toBe(1);
    await expect(button(page, old.title)).toHaveCount(0);
    expect(await saved(page)).toHaveLength(0);
    await page.request.post(`${fixture}/__advance`);
    await button(page, cn ? "开始对话" : "Start Chat").click();
    await expect(page).toHaveURL(/conversation=/);
    await expect(page.getByRole("article")).toHaveCount(0);
  });
}

test("focus revalidation after a missed reset broadcast discards only the missing chat", async ({
  page,
}) => {
  await page.context().addInitScript(() => {
    Object.defineProperty(window, "BroadcastChannel", {
      value: undefined,
      configurable: true,
    });
  });
  const character = await seedCharacter(page);
  const other = await seedCharacter(page, "Kanade");
  const chat = await seedConversation(page, character.id, "Reset this chat");
  const keep = await seedConversation(page, other.id, "Keep this chat");
  await page.request.post(`${api}/conversations/${keep.id}/messages`, {
    data: { role: "USER", content: "Unaffected history" },
  });
  await page.goto(`/?conversation=${chat.id}`);
  await send(page, "A completed turn");
  const focus = () =>
    page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const alert = page.getByRole("alert").first();
  await page.request.post(`${fixture}/__fault`, {
    data: {
      path: `/api/v1/conversations/${chat.id}/messages/window`,
      method: "GET",
      status: 503,
    },
  });
  await focus();
  await expect(alert).toBeVisible();
  await expect(userMessages(page)).toContainText("A completed turn");
  await expect(assistantMessages(page)).toHaveCount(1);
  await focus();
  await expect(alert).toHaveCount(0);

  const reset = await page.context().newPage();
  await reset.goto(`/characters/${character.id}`);
  await reset.locator('summary[aria-label="More character actions"]').click();
  const label = "Completely reset character";
  await button(reset, label).click();
  await reset.getByRole("dialog").getByRole("button", { name: label }).click();
  await expect(reset.getByRole("status")).toContainText(
    "Character reset successfully",
  );
  await focus();
  await expect(alert).toContainText("no longer exists");
  await expect(page.getByRole("article")).toHaveCount(0);
  await expect(button(page, "Retry response")).toHaveCount(0);
  await expect(button(page, "Send message")).toBeDisabled();
  await button(page, keep.title).click();
  await expect(userMessages(page)).toContainText("Unaffected history");
});

test("late stream completion cannot restore a conversation retired during generation", async ({
  page,
}) => {
  const character = await seedCharacter(page);
  const chat = await seedConversation(page, character.id, "Pending chat");
  await page.goto(`/?conversation=${chat.id}`);
  await input(page).fill("Pending deleted turn");
  await input(page).press("Enter");
  await expect(typingIndicator(page)).toHaveText("Luna is typing…");
  await expect(userMessages(page)).toContainText("Pending deleted turn");
  await page.request.delete(`${api}/conversations/${chat.id}`);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("alert").first()).toContainText(
    "no longer exists",
  );
  await page.request.post(`${fixture}/__advance`);
  await page.clock.runFor(1100);
  await expect(page.getByRole("article")).toHaveCount(0);
  await expect(button(page, "Retry response")).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveCount(0);
});

test("navigation pages preserve Continue and deep links outside the first 50 rows", async ({
  page,
}) => {
  const oldest = await seedCharacter(page, "Older companion");
  const oldChat = await seedConversation(page, oldest.id, "Older chat");
  for (let i = 0; i < 51; i++) {
    const newer = await seedCharacter(page, "Newer " + i);
    await seedConversation(page, newer.id, "Fresh " + i);
  }
  await page.goto("/characters");
  await expect(page.getByText("Older companion", { exact: true })).toHaveCount(
    0,
  );
  await button(page, "Load more characters").click();
  const card = page
    .getByRole("listitem")
    .filter({ has: page.getByText("Older companion", { exact: true }) });
  await card
    .getByRole("button", { name: "Continue Conversation", exact: true })
    .click();
  await expect(page).toHaveURL("/?conversation=" + oldChat.id);
  await expect(button(page, "Older chat")).toHaveAttribute(
    "aria-current",
    "true",
  );
  await button(page, "Load more conversations").click();
  await expect(button(page, "Older chat")).toHaveCount(1);
  await expect(button(page, "Fresh 0")).toBeVisible();
  await page.goto("/characters/" + oldest.id);
  await expect(button(page, "Continue Conversation")).toBeEnabled();
});
