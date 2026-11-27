import { test, expect, api, isBackendRequest } from "./fixtures";

test("character CRUD and independent chats persist through the BFF and PostgreSQL", async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const browserBackendRequests: string[] = [];
  page.on("request", (req) => {
    if (isBackendRequest(req.url())) browserBackendRequests.push(req.url());
  });
  await page.goto("/characters/new");
  await page
    .getByRole("textbox", { name: /Character Name/ })
    .fill("Step 7 companion");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Step 7 companion", exact: true }),
  ).toBeVisible();
  const characterId = new URL(page.url()).pathname.split("/").at(-1)!;
  await page.getByRole("link", { name: "Edit Character", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Personality", exact: true })
    .fill("Thoughtful / 温柔");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Step 7 companion", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Thoughtful / 温柔", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Start Chat", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Chat character", exact: true }),
  ).toContainText("Step 7 companion");
  const first = new URL(page.url()).searchParams.get("conversation")!;
  const input = page.getByRole("textbox", {
    name: "Your message",
    exact: true,
  });
  await input.fill("Persistent message / 你好");
  await input.press("Enter");
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(1);
  await page.reload();
  await expect(
    page.getByRole("article", { name: "Your message", exact: true }),
  ).toContainText("Persistent message / 你好");
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(1);
  const messages = await (
    await request.get(`${api}/conversations/${first}/messages`)
  ).json();
  expect(messages.map((m: { role: string }) => m.role)).toEqual([
    "USER",
    "ASSISTANT",
  ]);
  expect(messages[0].createdAt <= messages[1].createdAt).toBe(true);
  await page
    .getByLabel("Actions for Chat with Step 7 companion", { exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Conversation title" })
    .fill("Persisted Alpha");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Rename conversation", exact: true }),
  ).not.toBeVisible();
  await page.goto(`/characters/${characterId}`);
  await page
    .getByRole("button", { name: "New Conversation", exact: true })
    .click();
  await expect(page).toHaveURL(/conversation=/);
  await expect(page).not.toHaveURL(new RegExp(first));
  await expect(page.getByRole("article")).toHaveCount(0);
  await input.fill("Independent Beta");
  await input.press("Enter");
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(1);
  const second = new URL(page.url()).searchParams.get("conversation")!;
  await page
    .getByRole("button", { name: "Persisted Alpha", exact: true })
    .click();
  await expect(
    page.getByRole("article", { name: "Your message", exact: true }),
  ).toContainText("Persistent message / 你好");
  await page.getByRole("link", { name: "Characters", exact: true }).click();
  await page
    .getByRole("link", { name: "Step 7 companion", exact: true })
    .click();
  const more = page.getByLabel("More character actions", { exact: true });
  await more.focus();
  await more.press("Enter");
  await page
    .getByRole("button", { name: "Delete Character", exact: true })
    .click();
  const confirmation = page.getByRole("dialog", {
    name: "Delete character?",
    exact: true,
  });
  await expect(confirmation).toContainText("Step 7 companion");
  await expect(
    confirmation.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await confirmation
    .getByRole("button", { name: "Delete Character", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Character Library", exact: true }),
  ).toBeVisible();
  expect((await request.get(`${api}/characters/${characterId}`)).status()).toBe(
    404,
  );
  expect(
    (await (await request.get(`${api}/conversations/${first}`)).json())
      .characterId,
  ).toBeNull();
  await page
    .getByRole("button", { name: "Persisted Alpha", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Chat character", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(1);
  await page
    .getByLabel("Actions for Persisted Alpha", { exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Persisted Alpha", exact: true }),
  ).toHaveCount(0);
  expect(
    (await request.get(`${api}/conversations/${first}/messages`)).status(),
  ).toBe(404);
  expect(
    (
      await (
        await request.get(`${api}/conversations/${second}/messages`)
      ).json()
    ).map((m: { content: string }) => m.content)[0],
  ).toBe("Independent Beta");
  expect(browserBackendRequests).toEqual([]);
  expect(errors).toEqual([]);
});
