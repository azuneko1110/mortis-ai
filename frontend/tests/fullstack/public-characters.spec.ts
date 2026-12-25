import { readFileSync } from "node:fs";
import { test, expect, api, login } from "./fixtures";

test("a published character is copied, chatted with and outlives the original", async ({
  page,
  request,
  browser,
  baseURL,
  accounts,
}) => {
  const character = await (
    await request.post(`${api}/characters`, {
      data: {
        name: "Shared companion",
        description: "Loves quiet evenings.",
        personality: "Calm",
        systemPrompt: "Speak gently",
        avatar: "moon",
      },
    })
  ).json();
  for (const [name, enabled] of [
    ["Moon garden", true],
    ["Secret draft", false],
  ])
    expect(
      (
        await request.post(`${api}/characters/${character.id}/lore`, {
          data: { name, content: "Quiet.", keywords: ["garden"], enabled },
        })
      ).ok(),
    ).toBe(true);
  const image = readFileSync(
    new URL(
      "../../../backend/src/test/resources/portraits/static.png",
      import.meta.url,
    ),
  );
  expect(
    (
      await request.post(
        `${api}/characters/${character.id}/portraits/DEFAULT`,
        {
          multipart: {
            file: { name: "private.png", mimeType: "image/png", buffer: image },
          },
        },
      )
    ).ok(),
  ).toBe(true);

  await page.goto(`/characters/${character.id}`);
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Publish", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "View Public Page" }),
  ).toBeVisible();

  const context = await browser.newContext({ baseURL });
  try {
    const token = await login(context.request, accounts[1]);
    const headers = { "X-CSRF-TOKEN": token };
    // Public to read, but still closed to every owner and administrator route.
    for (const [method, path] of [
      ["GET", `characters/${character.id}`],
      ["DELETE", `characters/${character.id}`],
      ["DELETE", `characters/${character.id}/publication`],
      ["GET", `characters/${character.id}/memories`],
    ])
      expect(
        (
          await context.request.fetch(`${api}/${path}`, { method, headers })
        ).status(),
      ).toBe(404);
    expect(
      (
        await context.request.delete(
          `${api.replace("/api/v1", "/api/admin")}/public-characters/${character.id}`,
          { headers },
        )
      ).status(),
    ).toBe(403);

    const friend = await context.newPage();
    await friend.goto(`/discover/${character.id}`);
    await expect(friend.getByText(`By ${accounts[0].name}`)).toBeVisible();
    await friend.getByRole("button", { name: "Add to My Characters" }).click();
    await expect(friend).toHaveURL(/\/characters\/[0-9a-f-]{36}$/);
    const copy = friend.url().split("/").at(-1)!;
    expect(copy).not.toBe(character.id);

    expect(
      (await request.delete(`${api}/characters/${character.id}`)).status(),
    ).toBe(204);
    expect(
      (
        await context.request.get(`${api}/public-characters/${character.id}`)
      ).status(),
    ).toBe(404);

    const lore = await (
      await context.request.get(`${api}/characters/${copy}/lore`)
    ).json();
    expect(lore.map((entry: { name: string }) => entry.name)).toEqual([
      "Moon garden",
    ]);
    const portrait = await context.request.get(
      `/resources/portraits/${copy}/DEFAULT`,
    );
    expect(portrait.headers()["content-type"]).toBe("image/png");

    await friend.reload();
    await friend
      .getByRole("button", { name: "Start Chat", exact: true })
      .click();
    await friend
      .getByRole("textbox", { name: "Your message", exact: true })
      .fill("Hello from the copy");
    await friend
      .getByRole("button", { name: "Send message", exact: true })
      .click();
    await expect(
      friend.getByRole("article", { name: "Assistant message", exact: true }),
    ).toHaveCount(1, { timeout: 20_000 });
  } finally {
    await context.close();
  }
});
