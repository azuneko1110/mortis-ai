import type { Page } from "@playwright/test";
import {
  assistantMessages,
  expect,
  input,
  navigation,
  openCharacter,
  openGeneric,
  send,
  test,
  userMessages,
} from "./fixtures";

test.use({ viewport: { width: 390, height: 700 }, reducedMotion: "reduce" });

const back = (page: Page, name: string) =>
  page.getByRole("banner").getByRole("link", { name, exact: true });

test("the main pages stay one tap away, and every other page leads back", async ({
  page,
}) => {
  await openCharacter(page);
  const character = page.url();
  // Pages with their own bottom bar have a back link instead of the navigation.
  await expect(navigation(page)).toHaveCount(0);
  await back(page, "Back to Character Library").click();
  await expect(page).toHaveURL("/characters");

  for (const [name, path] of [
    ["Chats", "/chats"],
    ["Gallery", "/gallery"],
    ["Settings", "/settings"],
    ["Characters", "/characters"],
  ]) {
    const link = navigation(page).getByRole("link", { name, exact: true });
    await expect(link).toBeInViewport();
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await link.click();
    await expect(page).toHaveURL(path);
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("banner")).toHaveCount(0);
  }

  await page.goto(`${character}/memories`);
  await back(page, "Back").click();
  await expect(page).toHaveURL(character);
});

test("the chats page lists, renames and deletes conversations", async ({
  page,
}) => {
  await openGeneric(page);
  await send(page, "Hello from a phone");
  await back(page, "Back to Chats").click();
  await expect(page.getByRole("heading", { name: "Chats" })).toBeFocused();
  const main = page.getByRole("main");
  await main.getByRole("button", { name: /^New chat/ }).click();
  await expect(userMessages(page)).toContainText("Hello from a phone");
  await back(page, "Back to Chats").click();

  const menu = main.locator("summary");
  await menu.click();
  await main.getByRole("button", { name: "Rename", exact: true }).click();
  const rename = page.getByRole("dialog", { name: "Rename conversation" });
  await rename.getByRole("textbox").fill("Evening talk");
  await rename.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    main.getByRole("button", { name: /^Evening talk/ }),
  ).toBeVisible();

  await menu.click();
  // Deleting comes last, away from renaming.
  await expect(main.locator("details button").last()).toHaveText("Delete");
  await main.getByRole("button", { name: "Delete", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Delete conversation?" })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(main.getByText("No conversations yet.")).toBeVisible();
  await expect(page).toHaveURL("/chats");
  await main.getByRole("link", { name: "Choose a character" }).click();
  await expect(page).toHaveURL("/characters");
});

test("a new chat introduces the character and offers a first message", async ({
  page,
}) => {
  await openCharacter(page);
  const name = await page.getByRole("heading", { level: 1 }).innerText();
  await page.getByRole("button", { name: "Start Chat", exact: true }).click();
  const empty = page.getByRole("region", { name: "Empty conversation" });
  await expect(empty).toContainText(name);
  await page.getByRole("button", { name: "Hi, how was your day?" }).click();
  await expect(userMessages(page)).toContainText("Hi, how was your day?");
  await page.request.post("http://127.0.0.1:4199/__advance");
  await expect(assistantMessages(page)).toHaveCount(1);
  await expect(empty).toHaveCount(0);
  await expect(input(page)).toHaveValue("");
});

test("fields are large enough not to zoom in on phones", async ({ page }) => {
  await page.goto("/settings");
  for (const field of await page.locator("select, input").all())
    expect(
      await field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
    ).toBeGreaterThanOrEqual(16);
  await expect(
    page.getByRole("button", { name: "Log out", exact: true }),
  ).toBeVisible();
});
