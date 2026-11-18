import { test, expect, userMessages, setLanguage } from "./fixtures";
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
      await expect(resume).toHaveCSS("background-color", "rgb(127, 104, 187)");
      await expect(fresh).toHaveClass(/secondary-button/);
      await expect(fresh).toHaveCSS(
        "border-radius",
        surface === "library" ? "6px" : "8px",
      );
      const plus = fresh.locator("svg.lucide-plus");
      await expect(plus).toHaveAttribute("width", "18");
      await expect(plus).toHaveAttribute("height", "18");
      await expect(plus).toHaveAttribute("aria-hidden", "true");
      await page.mouse.move(0, 0);
      await expect(fresh).toHaveCSS("color", "rgb(85, 81, 95)");
      await expect(fresh).toHaveCSS("background-color", "rgb(255, 255, 255)");
      await expect(plus).toHaveAttribute("stroke", "currentColor");
      await expect(plus).toHaveCSS("color", "rgb(85, 81, 95)");
      await fresh.hover();
      await expect(fresh).toHaveCSS("color", "rgb(64, 57, 77)");
      await expect(fresh).toHaveCSS("background-color", "rgb(248, 246, 252)");
      await expect(plus).toHaveCSS("color", "rgb(64, 57, 77)");
      await fresh.focus();
      await expect(fresh).toHaveCSS(
        "box-shadow",
        "rgba(127, 104, 187, 0.18) 0px 0px 0px 3px",
      );
      await page.mouse.move(0, 0);
      await expect(plus.locator("..")).toHaveCSS("gap", "8px");
      await expect(plus.locator("..")).toHaveCSS("align-items", "center");
      await expect(plus.locator("..")).toHaveCSS("justify-content", "center");
      const group = (await plus.locator("..").boundingBox())!;
      const bounds = (await fresh.boundingBox())!;
      expect(group.x + group.width / 2).toBeCloseTo(
        bounds.x + bounds.width / 2,
        0,
      );
      expect(group.y + group.height / 2).toBeCloseTo(
        bounds.y + bounds.height / 2,
        0,
      );
      await expect(fresh).not.toHaveClass(/(^|\s)brand-button(\s|$)/);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      if (surface === "detail") {
        const a = (await resume.boundingBox())!,
          b = (await fresh.boundingBox())!;
        if (width === 1440) expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
        else expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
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
    data: { path: "/api/v1/conversations", method: "GET", status: 503 },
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
