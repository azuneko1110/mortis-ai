import {
  test,
  expect,
  input,
  send,
  actions,
  conversation,
  navigation,
  openDelete,
  finishReply,
} from "./fixtures";

test("keyboard reaches the composer, sends, and retains a visible focus indicator", async ({
  page,
}) => {
  // Start at the first interactive element; traverse normal document tab order.
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to content" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await page.keyboard.press("Tab");
  // The welcome screen now has a real library link, so Chromium tabs directly
  // into its content instead of focusing the otherwise empty scroll container.
  await expect(
    page.getByRole("link", { name: "Choose a companion" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(input(page)).toBeFocused();
  expect(
    await page
      .locator(".chat-composer")
      .evaluate((el) => getComputedStyle(el).boxShadow),
  ).not.toBe("none");
  await input(page).pressSequentially("Keyboard message");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("article", { name: "Your message", exact: true }),
  ).toContainText("Keyboard message");
  await expect(input(page)).toBeFocused();
  await finishReply(page);
  // Composer-specific focus treatment must not erase other textarea indicators.
  await page.goto("/characters/new");
  const description = page.getByRole("textbox", {
    name: "Description",
    exact: true,
  });
  await description.focus();
  await expect(description).toBeFocused();
  expect(
    await description.evaluate((el) => getComputedStyle(el).boxShadow),
  ).not.toBe("none");
});

test("conversation disclosure opens and closes with the keyboard", async ({
  page,
}) => {
  await send(page, "Menu test");
  const trigger = actions(page, "New chat");
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(
    navigation(page).getByRole("button", { name: "Rename", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(
    navigation(page).getByRole("button", { name: "Rename", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(
    navigation(page).getByRole("button", { name: "Rename", exact: true }),
  ).not.toBeVisible();
  await expect(trigger).toBeFocused();
});

test("keyboard rename traps focus, saves with Enter, and restores the opener", async ({
  page,
}) => {
  await send(page, "Rename test");
  await actions(page, "New chat").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: "Rename conversation",
    exact: true,
  });
  const title = dialog.getByRole("textbox", { name: "Conversation title" });
  await expect(title).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "Save", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(title).toBeFocused();
  await title.fill("Keyboard title");
  await page.keyboard.press("Enter");
  await expect(dialog).not.toBeVisible();
  await expect(conversation(page, "Keyboard title")).toBeVisible();
  await expect(actions(page, "Keyboard title")).toBeFocused();
});

test("Escape cancels rename and delete and returns focus without losing history", async ({
  page,
}) => {
  await send(page, "Keep after Escape");
  await actions(page, "New chat").click();
  await navigation(page)
    .getByRole("button", { name: "Rename", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Conversation title" })
    .fill("Unsaved title");
  await page.keyboard.press("Escape");
  await expect(conversation(page, "New chat")).toBeVisible();
  await expect(actions(page, "New chat")).toBeFocused();
  const dialog = await openDelete(page, "New chat");
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(actions(page, "New chat")).toBeFocused();
  await expect(
    page.getByRole("article", { name: "Your message", exact: true }),
  ).toContainText("Keep after Escape");
});

test("a queued dialog close does not steal focus from the composer", async ({
  page,
}) => {
  await send(page, "Focus regression");
  await actions(page, "New chat").click();
  await navigation(page)
    .getByRole("button", { name: "Rename", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Rename conversation",
    exact: true,
  });
  // Model a user moving focus immediately after close, before the browser
  // delivers its queued close event. Wait for the event, not a fixed delay.
  await dialog.evaluate(
    (element, composer) =>
      new Promise<void>((resolve) => {
        element.addEventListener("close", () => resolve(), { once: true });
        (element as HTMLDialogElement).close();
        composer?.focus();
      }),
    await input(page).elementHandle(),
  );
  await expect(dialog).not.toBeVisible();
  await expect(input(page)).toBeFocused();
});

test.describe("mobile navigation", () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });

  test("keyboard opens/closes the drawer, traps focus, and restores its trigger", async ({
    page,
  }) => {
    const trigger = page.getByRole("button", { name: "Open navigation" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const drawer = page.getByRole("dialog", {
      name: "Main navigation",
      exact: true,
    });
    const close = drawer.getByRole("button", { name: "Close navigation" });
    const newChat = drawer.getByRole("button", {
      name: "New chat",
      exact: true,
    });
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(close).toBeFocused();
    await expect(
      drawer.getByRole("link", { name: "Settings", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Shift+Tab");
    await expect(
      drawer.getByRole("button", { name: "Log out", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(newChat).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(drawer).not.toBeVisible();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await close.press("Enter");
    await expect(drawer).not.toBeVisible();
    await expect(trigger).toBeFocused();
  });

  test("nested conversation dialog closes without closing the drawer", async ({
    page,
  }) => {
    await send(page, "Mobile history");
    await page.getByRole("button", { name: "Open navigation" }).click();
    const drawer = page.getByRole("dialog", {
      name: "Main navigation",
      exact: true,
    });
    await actions(page, "New chat").click();
    await navigation(page)
      .getByRole("button", { name: "Rename", exact: true })
      .click();
    const renameDialog = page.getByRole("dialog", {
      name: "Rename conversation",
      exact: true,
    });
    await expect(renameDialog.getByRole("textbox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(renameDialog).not.toBeVisible();
    await expect(drawer).toBeVisible();
    await expect(actions(page, "New chat")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(drawer).not.toBeVisible();
    await expect(
      page.getByRole("button", { name: "Open navigation" }),
    ).toBeFocused();
  });
});
