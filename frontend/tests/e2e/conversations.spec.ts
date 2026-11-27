import {
  chatTest,
  test,
  switchToGeneric,
  expect,
  input,
  send,
  rename,
  conversation,
  openDelete,
  assistantMessages,
  userMessages,
  finishReply,
  navigation,
} from "./fixtures";

chatTest(
  "switches between independent stored generic conversations",
  async ({ page }) => {
    await send(page, "Message in Alpha");
    await rename(page, "New chat", "Alpha");
    await switchToGeneric(page);
    await expect(userMessages(page)).toHaveCount(0);
    await send(page, "Message in Beta");
    await rename(page, "New chat", "Beta");
    await conversation(page, "Alpha").click();
    await expect(userMessages(page)).toHaveCount(1);
    await expect(userMessages(page)).toContainText("Message in Alpha");
    await expect(assistantMessages(page)).toHaveCount(1);
    await conversation(page, "Beta").click();
    await expect(userMessages(page)).toHaveCount(1);
    await expect(userMessages(page)).toContainText("Message in Beta");
  },
);

chatTest(
  "cancel preserves data; confirming deletion selects the remaining conversation",
  async ({ page }) => {
    await send(page, "Keep this history");
    await rename(page, "New chat", "Keep");
    await switchToGeneric(page);
    await send(page, "Delete this history");
    await rename(page, "New chat", "Remove");
    const cancelled = await openDelete(page, "Remove");
    await cancelled
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await expect(conversation(page, "Remove")).toBeVisible();
    await expect(userMessages(page)).toContainText("Delete this history");
    const confirmed = await openDelete(page, "Remove");
    await confirmed
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect(conversation(page, "Remove")).toHaveCount(0);
    await expect(conversation(page, "Keep")).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(userMessages(page)).toContainText("Keep this history");
    await expect(
      navigation(page).getByRole("link", {
        name: "Create Character",
        exact: true,
      }),
    ).toBeFocused();
    const last = await openDelete(page, "Keep");
    await last.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Character Library" }),
    ).toBeVisible();
    await expect(userMessages(page)).toHaveCount(0);
  },
);

chatTest(
  "refresh restores both histories, renamed titles, and active selection",
  async ({ page }) => {
    await send(page, "Persist Alpha");
    await rename(page, "New chat", "Alpha");
    await switchToGeneric(page);
    await send(page, "Persist Beta");
    await rename(page, "New chat", "Beta");
    await conversation(page, "Alpha").click();
    await expect(conversation(page, "Alpha")).toHaveAttribute(
      "aria-current",
      "true",
    );
    await page.reload();
    await expect(conversation(page, "Alpha")).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(userMessages(page)).toContainText("Persist Alpha");
    await expect(assistantMessages(page)).toHaveCount(1);
    await conversation(page, "Beta").click();
    await expect(userMessages(page)).toContainText("Persist Beta");
    await expect(assistantMessages(page)).toHaveCount(1);
  },
);

chatTest(
  "a pending reply belongs to its originating conversation after switching",
  async ({ page }) => {
    await rename(page, "New chat", "Origin");
    await input(page).fill("Reply to Origin only");
    await input(page).press("Enter");
    await expect(page.getByRole("status")).toBeVisible();
    await switchToGeneric(page);
    await expect(userMessages(page)).toHaveCount(0);
    await expect(page.getByRole("status")).toHaveCount(0);
    await finishReply(page);
    await expect(assistantMessages(page)).toHaveCount(0);
    await conversation(page, "Origin").click();
    await expect(userMessages(page)).toContainText("Reply to Origin only");
    await expect(assistantMessages(page)).toHaveCount(1);
    await page.reload();
    await expect(assistantMessages(page)).toHaveCount(1);
  },
);

const api = "http://127.0.0.1:4199/__seed/api/v1";
for (const theme of ["light", "dark"] as const) {
  test(`header actions preserve history and stay reachable with collapsed navigation and on mobile in ${theme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width: 1280, height: 844 });
    const character = await (
      await page.request.post(`${api}/characters`, {
        data: { name: "Sora", avatar: "moon" },
      })
    ).json();
    const chat = await (
      await page.request.post(`${api}/conversations`, {
        data: { title: "Header actions", characterId: character.id },
      })
    ).json();
    for (const [role, content] of [
      ["USER", "Keep this saved message / 中文"],
      ["ASSISTANT", "We can take our time. 小さな一歩から。"],
    ])
      await page.request.post(`${api}/conversations/${chat.id}/messages`, {
        data: { role, content },
      });
    await page.goto(`/?conversation=${chat.id}`);
    const header = page.getByRole("banner");
    const identity = header.getByRole("region", {
      name: "Chat character",
      exact: true,
    });
    const menu = header.locator("summary");
    await expect(identity).toHaveText("Sora");
    await header
      .getByRole("button", { name: "Collapse sidebar", exact: true })
      .click();
    const expand = header.getByRole("button", {
      name: "Expand sidebar",
      exact: true,
    });
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#desktop-sidebar")).not.toBeVisible();
    await expect(identity).toBeVisible();
    await menu.focus();
    await menu.press("Enter");
    await expect(
      header.getByRole("link", { name: "Conversation summary", exact: true }),
    ).toBeInViewport();
    await expect(
      header.getByRole("button", { name: "Export JSON", exact: true }),
    ).toBeInViewport();
    await header.getByRole("button", { name: "Rename", exact: true }).click();
    const renameDialog = page.getByRole("dialog", {
      name: "Rename conversation",
      exact: true,
    });
    const title = renameDialog.getByRole("textbox", {
      name: "Conversation title",
      exact: true,
    });
    await expect(title).toBeFocused();
    await title.fill("Renamed from header");
    await title.press("Enter");
    await expect(renameDialog).not.toBeVisible();
    await expect(menu).toBeFocused();
    await expect(userMessages(page)).toContainText(
      "Keep this saved message / 中文",
    );
    await expect(assistantMessages(page)).toHaveCount(1);
    await expand.click();
    await expect(
      header.getByRole("button", { name: "Collapse sidebar", exact: true }),
    ).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#desktop-sidebar")).toBeVisible();
    await expect(conversation(page, "Renamed from header")).toBeVisible();

    await page.setViewportSize({ width: 320, height: 844 });
    await expect(identity).toBeVisible();
    await expect(
      page.getByRole("form", { name: "Message composer", exact: true }),
    ).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const openNavigation = header.getByRole("button", {
      name: "Open navigation",
      exact: true,
    });
    await openNavigation.press("Enter");
    const drawer = page.getByRole("dialog", {
      name: "Main navigation",
      exact: true,
    });
    await expect(
      navigation(page).getByRole("link", { name: "Settings", exact: true }),
    ).toBeVisible();
    await drawer
      .getByRole("button", { name: "Close navigation", exact: true })
      .press("Enter");
    await expect(drawer).not.toBeVisible();
    await expect(openNavigation).toBeFocused();
    await menu.focus();
    await menu.press("Enter");
    const remove = header.getByRole("button", { name: "Delete", exact: true });
    await expect(remove).toBeInViewport();
    await remove.click();
    const dialog = page.getByRole("dialog", {
      name: "Delete conversation?",
      exact: true,
    });
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(page).toHaveURL(/\/characters$/);
    await expect(
      page.getByRole("heading", { name: "Character Library", exact: true }),
    ).toBeFocused();
    await expect(userMessages(page)).toHaveCount(0);
    await expect(assistantMessages(page)).toHaveCount(0);
    expect(
      (await page.request.get(`${api}/conversations/${chat.id}`)).status(),
    ).toBe(404);
  });
}
