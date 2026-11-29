import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
const api = "http://127.0.0.1:4199/__seed/api/v1";

async function seed(page: Page) {
  const character = await (
    await page.request.post(`${api}/characters`, {
      data: { name: "Stage companion", personality: "Warm", avatar: "moon" },
    })
  ).json();
  const chat = await (
    await page.request.post(`${api}/conversations`, {
      data: { title: "Stage chat", characterId: character.id },
    })
  ).json();
  await page.request.post(`${api}/conversations/${chat.id}/messages`, {
    data: {
      role: "ASSISTANT",
      content:
        "[[mortis-expression:v1]]\n[narration]She looks up.[/narration]\n[dialogue]Good evening.[/dialogue]",
    },
  });
  return chat.id as string;
}

const stage = (page: Page) =>
  page.getByRole("complementary", { name: "Character stage" });
const style = (page: Page) =>
  page.getByRole("combobox", { name: "Chat style" });

test("visual novel style is chosen in Settings and persists across reloads", async ({
  page,
}) => {
  const chat = await seed(page);
  await page.goto(`/?conversation=${chat}`);
  await expect(page.locator(".mood-scope")).toHaveAttribute(
    "data-chat-style",
    "CLASSIC",
  );
  await expect(stage(page)).toHaveCount(0);

  await page.goto("/settings");
  await expect(style(page)).toHaveValue("CLASSIC");
  await style(page).selectOption("VISUAL_NOVEL");

  await page.goto(`/?conversation=${chat}`);
  await expect(page.locator(".mood-scope")).toHaveAttribute(
    "data-chat-style",
    "VISUAL_NOVEL",
  );
  await expect(stage(page)).toBeVisible();
  await expect(stage(page).getByText("Stage companion")).toBeVisible();
  const reply = page.getByRole("article", { name: /assistant/i });
  await expect(reply.locator(".stage-nameplate")).toHaveText("Stage companion");
  // The stage shows the portrait once, so replies drop their avatar.
  await expect(
    page.locator("li.message-row img, li.message-row svg"),
  ).toHaveCount(0);

  await page.reload();
  await expect(stage(page)).toBeVisible();
  await page.goto("/settings");
  await expect(style(page)).toHaveValue("VISUAL_NOVEL");
  await style(page).selectOption("CLASSIC");
  await page.goto(`/?conversation=${chat}`);
  await expect(stage(page)).toHaveCount(0);
});

test("visual novel style leaves pages outside a chat unchanged", async ({
  page,
}) => {
  await seed(page);
  await page.goto("/settings");
  await style(page).selectOption("VISUAL_NOVEL");
  await page.goto("/characters");
  await expect(page.locator(".mood-scope")).not.toHaveAttribute(
    "data-chat-style",
  );
});
