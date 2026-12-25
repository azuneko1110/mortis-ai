import type { Browser, Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { expect, test } from "./fixtures";

const api = "http://127.0.0.1:4199/__seed/api/v1";
const portrait = readFileSync(
  "../backend/src/test/resources/portraits/static.png",
);

async function seed(page: Page, name = "Luna") {
  const character = await (
    await page.request.post(`${api}/characters`, {
      data: {
        name,
        description: "A calm companion",
        systemPrompt: "Speak gently",
      },
    })
  ).json();
  for (const [lore, enabled] of [
    ["Moon garden", true],
    ["Secret draft", false],
  ])
    await page.request.post(`${api}/characters/${character.id}/lore`, {
      data: {
        name: lore,
        content: "A quiet garden.",
        keywords: ["garden"],
        enabled,
      },
    });
  await page.request.post(
    `${api}/characters/${character.id}/portraits/DEFAULT`,
    {
      multipart: {
        file: { name: "me.png", mimeType: "image/png", buffer: portrait },
      },
    },
  );
  return character as { id: string; name: string };
}

const publish = (page: Page, id: string) =>
  page.request.put(`${api}/characters/${id}/publication`);

/** A second signed-in account in its own browser context. */
async function signIn(browser: Browser, email: string) {
  const context = await browser.newContext({
    baseURL: "http://127.0.0.1:4173",
    locale: "en-US",
  });
  const { token } = await (await context.request.get("/auth/csrf")).json();
  const login = await context.request.post("/auth/login", {
    headers: { "X-CSRF-TOKEN": token },
    data: { email, password: "fixture-password" },
  });
  expect(login.ok()).toBe(true);
  return context;
}

test("the owner reviews what becomes public, publishes and unpublishes", async ({
  page,
}) => {
  const character = await seed(page);
  await page.goto(`/characters/${character.id}`);
  const open = page.getByRole("button", { name: "Publish", exact: true });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Publish “Luna”?" });
  await expect(dialog).toContainText("system prompt");
  await expect(dialog).toContainText("Your conversations, memories");
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();

  await open.click();
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  await page.getByRole("link", { name: "View Public Page" }).click();
  await expect(page).toHaveURL(`/discover/${character.id}`);
  await expect(page.getByText("Published by you")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add to My Characters" }),
  ).toHaveCount(0);

  await page.getByRole("link", { name: "Manage Character" }).click();
  await page.getByRole("button", { name: "Unpublish", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Unpublish", exact: true })
    .click();
  await expect(open).toBeVisible();
  await page.goto(`/discover/${character.id}`);
  await expect(
    page.getByRole("heading", { name: "Character Not Available" }),
  ).toBeVisible();
});

test("another user adds an independent copy that stays after unpublishing", async ({
  page,
  browser,
}) => {
  const character = await seed(page);
  await publish(page, character.id);
  const context = await signIn(browser, "friend@example.test");
  try {
    const friend = await context.newPage();
    await friend.goto("/");
    // An empty library opens on Discover.
    await expect(
      friend.getByRole("link", { name: "Discover", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(friend.getByText("By Fixture Member")).toBeVisible();
    await friend.getByRole("link", { name: "Luna" }).click();
    const avatar = friend.getByRole("img", { name: /Luna/ });
    await expect
      .poll(() =>
        avatar.evaluate((image) => (image as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
    await friend.getByRole("tab", { name: "Lore", exact: true }).click();
    await expect(friend.getByRole("tabpanel")).toContainText("Moon garden");
    await expect(friend.getByRole("tabpanel")).not.toContainText(
      "Secret draft",
    );
    await expect(friend.getByRole("button", { name: "Take Down" })).toHaveCount(
      0,
    );

    await friend.getByRole("button", { name: "Add to My Characters" }).click();
    await expect(friend).toHaveURL(/\/characters\/[0-9a-f-]{36}$/);
    expect(friend.url()).not.toContain(character.id);
    await expect(
      friend.getByText("Copied from a public character by Fixture Member."),
    ).toBeVisible();
    await expect(
      friend.getByRole("button", { name: "Publish", exact: true }),
    ).toHaveCount(0);
    await expect(
      friend.getByRole("button", { name: "Start Chat", exact: true }),
    ).toBeEnabled();

    await page.request.delete(`${api}/characters/${character.id}/publication`);
    await friend.reload();
    await expect(
      friend.getByRole("heading", { name: "Luna", exact: true }),
    ).toBeVisible();
    // With characters of their own, the page opens on those.
    await friend.goto("/characters");
    const tabs = friend.getByRole("navigation", { name: "Character lists" });
    await expect(
      tabs.getByRole("link", { name: "My Characters" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(friend.getByRole("link", { name: "Luna" })).toBeVisible();
    await tabs.getByRole("link", { name: "Discover" }).click();
    await expect(friend).toHaveURL("/characters?tab=discover");
    await expect(friend.getByText("No public characters yet")).toBeVisible();
  } finally {
    await context.close();
  }
});

test("an administrator can take a character down but not edit it", async ({
  page,
  browser,
}) => {
  const character = await seed(page);
  await publish(page, character.id);
  const context = await signIn(browser, "admin@example.test");
  try {
    const admin = await context.newPage();
    await admin.goto(`/characters/${character.id}/edit`);
    await expect(
      admin.getByRole("heading", { name: "Character Not Found" }),
    ).toBeVisible();
    await admin.goto(`/discover/${character.id}`);
    await admin.getByRole("button", { name: "Take Down" }).click();
    await admin
      .getByRole("dialog")
      .getByRole("button", { name: "Take Down" })
      .click();
    await expect(admin).toHaveURL("/characters?tab=discover");
    await expect(admin.getByText("No public characters yet")).toBeVisible();
  } finally {
    await context.close();
  }
});

test("the list loads further pages and fits a phone", async ({ page }) => {
  for (let index = 0; index < 26; index++) {
    const response = await page.request.post(`${api}/characters`, {
      data: { name: `Companion ${index}` },
    });
    await publish(page, (await response.json()).id);
  }
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/discover");
  const cards = page.getByRole("link", { name: /^Companion/ });
  await expect(cards).toHaveCount(24);
  await expect(cards.first()).toHaveText("Companion 25");
  await page.getByRole("button", { name: "Load more characters" }).click();
  await expect(cards).toHaveCount(26);
  await cards.first().click();
  await expect(page.getByRole("tab", { name: "Lore" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});
