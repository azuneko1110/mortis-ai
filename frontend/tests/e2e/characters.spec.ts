import { editorSection } from "./fixtures";
import type { Page } from "@playwright/test";
import type { Character } from "../../app/features/characters/types/character";
import type { ConversationState } from "../../app/features/conversations/types/conversation";
import {
  test,
  expect,
  navigation,
  input,
  send,
  finishReply,
  userMessages,
  assistantMessages,
  conversation,
  setLanguage,
} from "./fixtures";

async function library(page: Page) {
  await navigation(page)
    .getByRole("link", { name: "Characters", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Character Library", exact: true }),
  ).toBeVisible();
}

async function createCharacter(page: Page, name = "Luna") {
  await library(page);
  await page
    .getByRole("link", { name: "Create Character", exact: true })
    .click();
  await page.getByRole("textbox", { name: /Character Name/ }).fill(name);
  await page
    .getByRole("textbox", { name: "Description", exact: true })
    .fill("A calm companion / 安静的伙伴");
  await page
    .getByRole("textbox", { name: "Personality", exact: true })
    .fill("Thoughtful and kind");
  await editorSection(page, "system");
  await page
    .getByRole("textbox", { name: "System Prompt", exact: true })
    .fill("<script>Configuration, never executed</script>");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: name.trim(), exact: true }),
  ).toBeVisible();
  return new URL(page.url()).pathname.split("/").at(-1)!;
}

async function savedCharacters(page: Page): Promise<Character[]> {
  return (
    await page.request.get("http://127.0.0.1:4199/__seed/api/v1/characters")
  ).json();
}
async function savedConversations(page: Page): Promise<ConversationState> {
  const conversations = await (
    await page.request.get("http://127.0.0.1:4199/__seed/api/v1/conversations")
  ).json();
  const messages = (
    await Promise.all(
      conversations.map(async (item: { id: string }) =>
        (
          await page.request.get(
            `http://127.0.0.1:4199/__seed/api/v1/conversations/${item.id}/messages`,
          )
        ).json(),
      ),
    )
  ).flat();
  return {
    conversations,
    messages,
    activeConversationId: new URL(page.url()).searchParams.get("conversation"),
  };
}

const chatCharacter = (page: Page) =>
  page.getByRole("region", { name: "Chat character", exact: true });
const deleteDialog = (page: Page) =>
  page.getByRole("dialog", { name: "Delete character?", exact: true });

async function moreActions(page: Page) {
  const summary = page.locator('summary[aria-label="More character actions"]');
  if (
    !(await summary
      .locator("..")
      .evaluate((el) => (el as HTMLDetailsElement).open))
  )
    await summary.click();
}

async function deleteCharacter(page: Page) {
  await moreActions(page);
  await page
    .getByRole("button", { name: "Delete Character", exact: true })
    .click();
  await expect(deleteDialog(page)).toContainText(
    "conversations and messages will be kept as generic chats",
  );
  await deleteDialog(page)
    .getByRole("button", { name: "Delete Character", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Character Library", exact: true }),
  ).toBeVisible();
}

test("empty library, required validation, field limits, and duplicate submission protection", async ({
  page,
}) => {
  await library(page);
  await expect(
    page.getByRole("heading", { name: "No characters yet" }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Create Character", exact: true })
    .click();
  const name = page.getByRole("textbox", { name: /Character Name/ });
  await name.fill("   ");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("alert")).toHaveText("This field is required.");
  await expect(name).toHaveAttribute("maxlength", "80");
  await expect(
    page.getByRole("textbox", {
      name: "System Prompt",
      exact: true,
      includeHidden: true,
    }),
  ).toHaveAttribute("maxlength", "4000");
  await name.fill("  Luna  ");
  // Two submissions in one browser event turn must create only one record.
  await page
    .getByRole("form", { name: "Character information" })
    .evaluate((form) => {
      (form as HTMLFormElement).requestSubmit();
      (form as HTMLFormElement).requestSubmit();
    });
  await expect(
    page.getByRole("heading", { name: "Luna", exact: true }),
  ).toBeVisible();
  await expect.poll(async () => (await savedCharacters(page)).length).toBe(1);
  expect((await savedCharacters(page))[0].name).toBe("Luna");
});

test("create, refresh, edit all fields, and cancel editing without losing identity", async ({
  page,
}) => {
  const id = await createCharacter(page);
  const [before] = await savedCharacters(page);
  await page.reload();
  await page
    .getByRole("tab", { name: "Generation Rules", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Luna", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("<script>Configuration, never executed</script>", {
      exact: true,
    }),
  ).toBeVisible();
  await page.clock.runFor(1000);
  await page.getByRole("link", { name: "Edit Character", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: /Character Name/ }),
  ).toHaveValue("Luna");
  await page.getByRole("textbox", { name: /Character Name/ }).fill("  星光  ");
  await page
    .getByRole("textbox", { name: "Description", exact: true })
    .fill("  Updated description  ");
  await page
    .getByRole("textbox", { name: "Personality", exact: true })
    .fill("  Updated personality  ");
  await editorSection(page, "system");
  await page
    .getByRole("textbox", { name: "System Prompt", exact: true })
    .fill("  Updated configuration  ");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "星光", exact: true }),
  ).toBeVisible();
  const [after] = await savedCharacters(page);
  expect(after).toMatchObject({
    id,
    createdAt: before.createdAt,
    name: "星光",
    description: "Updated description",
    personality: "Updated personality",
    systemPrompt: "Updated configuration",
    avatar: before.avatar,
  });
  expect(after.updatedAt > before.updatedAt).toBe(true);
  await page.getByRole("link", { name: "Edit Character", exact: true }).click();
  await page
    .getByRole("textbox", { name: /Character Name/ })
    .fill("Unsaved name");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("link", { name: "Cancel", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "星光", exact: true }),
  ).toBeVisible();
  await library(page);
  await expect(
    page.getByRole("link", { name: "星光", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Updated description", { exact: true }),
  ).toBeVisible();
});

test("character deletion supports Cancel and Escape, and confirmation persists", async ({
  page,
}) => {
  await createCharacter(page);
  await moreActions(page);
  const trigger = page.getByRole("button", {
    name: "Delete Character",
    exact: true,
  });
  await trigger.click();
  await expect(deleteDialog(page)).toHaveCSS("border-radius", "12px");
  for (const name of ["Cancel", "Delete Character"]) {
    await expect(
      deleteDialog(page).getByRole("button", { name, exact: true }),
    ).toHaveCSS("border-radius", "6px");
  }
  await expect(
    deleteDialog(page).getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(deleteDialog(page)).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await deleteDialog(page)
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Luna", exact: true }),
  ).toBeVisible();
  expect(await savedCharacters(page)).toHaveLength(1);
  await deleteCharacter(page);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "No characters yet" }),
  ).toBeVisible();
  expect(await savedCharacters(page)).toHaveLength(0);
});

test("one character has multiple independent conversations; navigation preserves pending replies", async ({
  page,
}) => {
  const id = await createCharacter(page);
  await library(page);
  await page.getByRole("button", { name: "Start Chat", exact: true }).click();
  await expect(chatCharacter(page)).toHaveText("Luna");
  await input(page).fill("First character history");
  await input(page).press("Enter");
  await expect(page.getByRole("status")).toBeVisible();
  await library(page);
  await page
    .getByRole("button", { name: "New Conversation", exact: true })
    .click();
  await expect(chatCharacter(page)).toHaveText("Luna");
  await expect(userMessages(page)).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveCount(0);
  await finishReply(page);
  await expect(assistantMessages(page)).toHaveCount(0);
  await send(page, "Second character history");
  const saved = await savedConversations(page);
  expect(saved.conversations).toHaveLength(2);
  expect(saved.conversations.every((item) => item.characterId === id)).toBe(
    true,
  );
  // Identical default titles are valid; after both replies, recency order puts
  // the second conversation first. Assert each independent history explicitly.
  const buttons = navigation(page)
    .getByRole("list")
    .getByRole("button", { name: "Chat with Luna", exact: true });
  await buttons.nth(1).click();
  await expect(userMessages(page)).toContainText("First character history");
  await expect(assistantMessages(page)).toHaveCount(1);
  await expect(chatCharacter(page)).toHaveText("Luna");
  await buttons.nth(0).click();
  await expect(userMessages(page)).toContainText("Second character history");
  await page.reload();
  await expect(chatCharacter(page)).toHaveText("Luna");
  await expect(userMessages(page)).toContainText("Second character history");
});

test("deleting the active character keeps all conversations, titles, messages, and pending reply", async ({
  page,
}) => {
  const id = await createCharacter(page);
  await page.getByRole("button", { name: "Start Chat", exact: true }).click();
  await send(page, "First retained history");
  await library(page);
  await page.getByRole("link", { name: "Luna", exact: true }).click();
  await page
    .getByRole("button", { name: "New Conversation", exact: true })
    .click();
  await input(page).fill("Reply pending during character deletion");
  await input(page).press("Enter");
  await expect(page.getByRole("status")).toBeVisible();
  const before = await savedConversations(page);
  await library(page);
  await page.getByRole("link", { name: "Luna", exact: true }).click();
  await deleteCharacter(page);
  const detached = await savedConversations(page);
  // Selection lives in the chat URL; library navigation has no active chat.
  expect(
    detached.conversations.map((item) => ({ ...item, characterId: id })),
  ).toEqual(before.conversations);
  expect(detached.messages).toEqual(before.messages);
  expect(
    detached.conversations.every((item) => item.characterId === null),
  ).toBe(true);
  // Return through the sidebar: selecting a conversation must navigate to chat.
  await navigation(page)
    .getByRole("list")
    .getByRole("button", { name: "Chat with Luna", exact: true })
    .nth(0)
    .click();
  await expect(chatCharacter(page)).toHaveCount(0);
  await expect(userMessages(page)).toContainText(
    "Reply pending during character deletion",
  );
  await finishReply(page);
  await expect(assistantMessages(page)).toHaveCount(1);
  await page.reload();
  await expect(userMessages(page)).toContainText(
    "Reply pending during character deletion",
  );
  expect(
    (await savedConversations(page)).conversations.every(
      (item) => item.characterId === null,
    ),
  ).toBe(true);
});

test("generic chats keep null associations and never inherit a selected character", async ({
  page,
}) => {
  await send(page, "Original generic history");
  const generic = (await savedConversations(page)).activeConversationId;
  const id = await createCharacter(page);
  await page.getByRole("button", { name: "Start Chat", exact: true }).click();
  await expect(chatCharacter(page)).toHaveText("Luna");
  await conversation(page, "New chat").click();
  await expect(chatCharacter(page)).toHaveCount(0);
  await expect(userMessages(page)).toContainText("Original generic history");
  await navigation(page)
    .getByRole("list")
    .getByRole("button", { name: "Chat with Luna", exact: true })
    .click();
  await expect(chatCharacter(page)).toHaveText("Luna");
  await page
    .getByRole("button", { name: "New chat", exact: true })
    .first()
    .click();
  await expect(chatCharacter(page)).toHaveCount(0);
  const state = await savedConversations(page);
  expect(
    state.conversations.find((item) => item.id === generic)?.characterId,
  ).toBeNull();
  expect(
    state.conversations.find((item) => item.characterId === id),
  ).toBeDefined();
  expect(
    state.conversations.find((item) => item.id === state.activeConversationId)
      ?.characterId,
  ).toBeNull();
});

test("invalid character IDs show a not-found state on details and edit routes", async ({
  page,
}) => {
  for (const path of ["/characters/missing", "/characters/missing/edit"]) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: "Character Not Found", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", {
        name: "Back to Character Library",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Main navigation", exact: true }),
    ).toBeVisible();
  }
});

test("Chinese forms and library preserve all user-created content", async ({
  page,
}) => {
  await library(page);
  await setLanguage(page, "zh-CN");
  await expect(
    page.getByRole("heading", { name: "角色库", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "创建角色", exact: true }).click();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("此项为必填项。");
  await page.getByRole("textbox", { name: /角色名称/ }).fill("Luna / 星光");
  await page
    .getByRole("textbox", { name: "角色简介", exact: true })
    .fill("User text stays original");
  await editorSection(page, "system");
  await page
    .getByRole("textbox", { name: "系统提示词", exact: true })
    .fill("保持原文 / configuration");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Luna / 星光", exact: true }),
  ).toBeVisible();
  await setLanguage(page, "en");
  await expect(
    page.getByText("User text stays original", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("tab", { name: "Generation Rules", exact: true })
    .click();
  await expect(
    page.getByText("保持原文 / configuration", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Luna / 星光", exact: true }),
  ).toBeVisible();
});

test("keyboard form navigation, validation focus, saving, and delete-dialog focus trap", async ({
  page,
}) => {
  await library(page);
  await page
    .getByRole("link", { name: "Create Character", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Create Character", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator('[role="tab"][id$="-tab-basic"]')).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("textbox", { name: /Character Name/ }),
  ).toBeFocused();
  await page.keyboard.type("Keyboard companion");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("textbox", { name: "Description", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("textbox", { name: "Personality", exact: true }),
  ).toBeFocused();
  await editorSection(page, "behavior");
  await page.getByRole("combobox", { name: "Character Initiative" }).focus();
  await expect(
    page.getByRole("combobox", { name: "Character Initiative" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("combobox", { name: "Expression Style" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("combobox", { name: "Response Length" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("checkbox", { name: "Fictional Internal Monologue" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Keyboard companion", exact: true }),
  ).toBeVisible();
  await moreActions(page);
  const trigger = page.getByRole("button", {
    name: "Delete Character",
    exact: true,
  });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(
    deleteDialog(page).getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    deleteDialog(page).getByRole("button", {
      name: "Delete Character",
      exact: true,
    }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    deleteDialog(page).getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("corrupt or unavailable character storage does not break the app", async ({
  page,
}) => {
  await page.evaluate(() =>
    localStorage.setItem("mortis-ai:characters:v1", "{broken"),
  );
  await page.goto("/characters");
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "No characters yet" }),
  ).toBeVisible();
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
  });
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "No characters yet" }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Create Character", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: /Character Name/ })
    .fill("Memory only");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Memory only", exact: true }),
  ).toBeVisible();
});

test("backend deletion detaches associations across refresh without consulting legacy storage", async ({
  page,
}) => {
  const id = await createCharacter(page);
  await page.getByRole("button", { name: "Start Chat", exact: true }).click();
  await send(page, "Keep me after storage recovery");
  await page.request.delete(
    `http://127.0.0.1:4199/__seed/api/v1/characters/${id}`,
  );
  await page.reload();
  await expect(userMessages(page)).toContainText(
    "Keep me after storage recovery",
  );
  await expect(chatCharacter(page)).toHaveCount(0);
  await expect
    .poll(async () =>
      (await savedConversations(page)).conversations.find(
        (item) => item.characterId === id,
      ),
    )
    .toBeUndefined();
  await expect(assistantMessages(page)).toHaveCount(1);
});

test("multiple empty chats and different characters retain their original associations after editing", async ({
  page,
}) => {
  const luna = await createCharacter(page);
  await page.getByRole("button", { name: "Start Chat", exact: true }).click();
  await library(page);
  await page
    .getByRole("button", { name: "New Conversation", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await savedConversations(page)).conversations.filter(
          (item) => item.characterId === luna,
        ).length,
    )
    .toBe(2);
  const sol = await createCharacter(page, "Sol");
  await page.getByRole("button", { name: "Start Chat", exact: true }).click();
  await send(page, "Sol history only");
  await expect(chatCharacter(page)).toHaveText("Sol");
  const before = await savedConversations(page);
  await library(page);
  await page.getByRole("link", { name: "Luna", exact: true }).click();
  await page.getByRole("link", { name: "Edit Character", exact: true }).click();
  await page
    .getByRole("textbox", { name: /Character Name/ })
    .fill("Luna renamed");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Luna renamed", exact: true }),
  ).toBeVisible();
  await navigation(page)
    .getByRole("list")
    .getByRole("button", { name: "Chat with Luna", exact: true })
    .nth(0)
    .click();
  await expect(chatCharacter(page)).toHaveText("Luna renamed");
  await expect(userMessages(page)).toHaveCount(0);
  expect(await savedConversations(page)).toMatchObject({
    conversations: before.conversations,
    messages: before.messages,
  });
  await conversation(page, "Chat with Sol").click();
  await expect(chatCharacter(page)).toHaveText("Sol");
  await expect(userMessages(page)).toContainText("Sol history only");
  expect(
    (await savedConversations(page)).conversations.find(
      (item) => item.characterId === sol,
    ),
  ).toBeDefined();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`library primary actions use lavender states and sizing in ${colorScheme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await createCharacter(page);
    // Detail and Library opt into the same shared primary styling.
    await expect(
      page.getByRole("button", { name: "Start Chat", exact: true }),
    ).toHaveClass(/brand-button/);
    await library(page);
    const create = page.getByRole("link", {
      name: "Create Character",
      exact: true,
    });
    const start = page.getByRole("button", { name: "Start Chat", exact: true });
    await expect(start).toBeEnabled();
    for (const [action, height, radius, fontSize] of [
      [create, "48px", "8px", "16px"],
      [start, "44px", "6px", "15px"],
    ] as const) {
      await page.mouse.move(0, 0);
      await expect(action).toHaveCSS("background-color", "rgb(127, 104, 187)");
      await expect(action).toHaveCSS("color", "rgb(255, 255, 255)");
      await expect(action).toHaveCSS("border-width", "0px");
      await expect(action).toHaveCSS("height", height);
      await expect(action).toHaveCSS("border-radius", radius);
      await expect(action).toHaveCSS("font-size", fontSize);
      await expect(action).toHaveCSS("font-weight", "600");
      const bounds = await action.boundingBox();
      await action.hover();
      await expect(action).toHaveCSS("background-color", "rgb(114, 91, 174)");
      await page.mouse.down();
      await expect(action).toHaveCSS("background-color", "rgb(104, 79, 165)");
      await expect(action).toHaveCSS("filter", "none");
      expect(await action.boundingBox()).toEqual(bounds);
      await page.mouse.move(0, 0);
      await page.mouse.up();
      await page.keyboard.press("Tab");
      await action.focus();
      await expect(action).toHaveCSS("outline-style", "none");
      await expect(action).toHaveCSS(
        "box-shadow",
        "rgba(127, 104, 187, 0.18) 0px 0px 0px 3px",
      );
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(create).toBeInViewport();
    await expect(start).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/resources/mutations", async (route) => {
      if (route.request().method() === "POST") await pending;
      await route.continue();
    });
    await start.click();
    try {
      await expect(start).toBeDisabled();
      await expect(start).toHaveCSS("background-color", "rgb(216, 208, 234)");
      await expect(start).toHaveCSS("color", "rgb(83, 69, 103)");
    } finally {
      release();
    }
    await expect(chatCharacter(page)).toHaveText("Luna");
  });
}

test.describe("mobile character library", () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  test("drawer navigation, responsive cards, and creation use the existing shell", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "Open navigation" }).click();
    await navigation(page)
      .getByRole("link", { name: "Characters", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Main navigation", exact: true }),
    ).not.toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Character Library", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "Create Character", exact: true })
      .click();
    await page
      .getByRole("textbox", { name: /Character Name/ })
      .fill("Mobile companion");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Mobile companion", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "Back to Character Library", exact: true })
      .click();
    await expect(
      page.getByRole("link", { name: "Mobile companion", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page.getByRole("button", { name: "Start Chat", exact: true }).click();
    await expect(chatCharacter(page)).toHaveText("Mobile companion");
    await send(page, "Mobile character chat");
  });
});
