import { choose, chosen, test, expect } from "./fixtures";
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
  page.getByRole("radiogroup", { name: "Chat style" });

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
  await expect(chosen(style(page))).toHaveValue("CLASSIC");
  await choose(style(page), "VISUAL_NOVEL");

  await page.goto(`/?conversation=${chat}`);
  await expect(page.locator(".mood-scope")).toHaveAttribute(
    "data-chat-style",
    "VISUAL_NOVEL",
  );
  await expect(stage(page)).toBeVisible();
  await expect(stage(page).getByText("Stage companion")).toBeVisible();
  // Without romance the meter shows familiarity.
  await expect(stage(page).getByText("Neutral", { exact: true })).toBeVisible();
  await expect(
    stage(page).getByText("Stranger", { exact: true }),
  ).toBeVisible();
  await expect(
    stage(page).getByRole("meter", { name: "Familiarity" }),
  ).toHaveAttribute("aria-valuenow", "0");
  const reply = page.getByRole("article", { name: /assistant/i });
  await expect(reply).toBeVisible();
  // The name is shown once, on the stage.
  await expect(
    page.locator("#main-content").getByText("Stage companion"),
  ).toHaveCount(1);
  await expect(page.getByRole("banner").getByText("Stage chat")).toBeHidden();
  // The stage shows the portrait once, so replies drop their avatar.
  await expect(
    page.locator("li.message-row img, li.message-row svg"),
  ).toHaveCount(0);

  await page.reload();
  await expect(stage(page)).toBeVisible();
  await page.goto("/settings");
  await expect(chosen(style(page))).toHaveValue("VISUAL_NOVEL");
  await choose(style(page), "CLASSIC");
  await page.goto(`/?conversation=${chat}`);
  await expect(stage(page)).toHaveCount(0);
});

test("visual novel style leaves pages outside a chat unchanged", async ({
  page,
}) => {
  await seed(page);
  await page.goto("/settings");
  await choose(style(page), "VISUAL_NOVEL");
  await page.goto("/characters");
  await expect(page.locator(".mood-scope")).not.toHaveAttribute(
    "data-chat-style",
  );
});

test("drafts survive switching between the character stage and ordinary chat", async ({
  page,
}) => {
  const id = await seed(page);
  const plain = await (
    await page.request.post(api + "/conversations", {
      data: { title: "Plain chat", characterId: null },
    })
  ).json();
  await page.goto("/settings");
  await choose(style(page), "VISUAL_NOVEL");
  await page.goto("/?conversation=" + id);
  const box = page.getByRole("textbox", { name: "Your message", exact: true });
  await box.fill("Stage draft");
  await page.getByRole("button", { name: "Plain chat", exact: true }).click();
  await expect(page).toHaveURL("/?conversation=" + plain.id);
  await expect(box).toHaveValue("");
  await box.fill("Plain draft");
  await page.getByRole("button", { name: "Stage chat", exact: true }).click();
  await expect(box).toHaveValue("Stage draft");
  await page.getByRole("button", { name: "Plain chat", exact: true }).click();
  await expect(box).toHaveValue("Plain draft");
});
