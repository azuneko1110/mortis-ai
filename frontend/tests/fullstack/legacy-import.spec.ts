import { test, expect } from "@playwright/test";
import { legacyData } from "../support/legacy-data.ts";

test("explicit legacy import persists ordered history and survives refresh/retry without duplicates", async ({
  page,
  request,
}) => {
  const api = "http://127.0.0.1:8089/api/v1";
  const beforeCharacters = await (
    await request.get(`${api}/characters`)
  ).json();
  const beforeConversations = await (
    await request.get(`${api}/conversations`)
  ).json();
  const directBackendRequests: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).port === "8089")
      directBackendRequests.push(req.url());
  });
  const source = legacyData();
  await page.goto("/import");
  await page.evaluate((data) => {
    localStorage.setItem(
      "mortis-ai:characters:v1",
      JSON.stringify(data.characters),
    );
    localStorage.setItem(
      "mortis-ai:conversations:v1",
      JSON.stringify(data.history),
    );
  }, source);
  await page
    .getByRole("button", { name: "Preview browser data", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Import confirmed data", exact: true }),
  ).toBeDisabled();
  expect(await (await request.get(`${api}/characters`)).json()).toEqual(
    beforeCharacters,
  );
  await page.getByRole("checkbox").check();
  await page
    .getByRole("button", { name: "Import confirmed data", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Import complete", exact: true }),
  ).toBeFocused();
  const afterCharacters = await (await request.get(`${api}/characters`)).json();
  const afterConversations = await (
    await request.get(`${api}/conversations`)
  ).json();
  expect(afterCharacters).toHaveLength(beforeCharacters.length + 1);
  expect(afterConversations).toHaveLength(beforeConversations.length + 2);
  for (const original of beforeCharacters)
    expect(afterCharacters).toContainEqual(original);
  for (const original of beforeConversations)
    expect(afterConversations).toContainEqual(original);
  const importedCharacter = afterCharacters.find(
    (c: { name: string }) => c.name === "Legacy Luna",
  );
  expect(importedCharacter.createdAt).toBe("2026-11-12T12:00:00Z");
  await page
    .getByRole("link", { name: "Open imported conversation", exact: true })
    .click();
  await expect(page).toHaveURL(/\?conversation=[0-9a-f-]+$/);
  const id = new URL(page.url()).searchParams.get("conversation")!;
  await expect(
    page.getByRole("region", { name: "Chat character", exact: true }),
  ).toContainText("Legacy Luna");
  await expect(
    page.getByRole("article", { name: "Your message", exact: true }),
  ).toContainText("Legacy user / 你好");
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toContainText("Legacy assistant");
  const messages = await (
    await request.get(`${api}/conversations/${id}/messages`)
  ).json();
  expect(messages.map((m: { role: string }) => m.role)).toEqual([
    "USER",
    "ASSISTANT",
  ]);
  expect(messages[0].createdAt).toBe("2026-11-12T12:00:00Z");
  expect(messages[1].createdAt).toBe("2026-11-12T12:00:00.000001Z");
  await page.reload();
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(1);
  await page.goto("/import");
  await page
    .getByRole("button", { name: "Preview browser data", exact: true })
    .click();
  await page.getByRole("checkbox").check();
  await page
    .getByRole("button", { name: "Import confirmed data", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "This snapshot was already imported",
      exact: true,
    }),
  ).toBeVisible();
  expect(await (await request.get(`${api}/characters`)).json()).toEqual(
    afterCharacters,
  );
  expect(await (await request.get(`${api}/conversations`)).json()).toEqual(
    afterConversations,
  );
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem("mortis-ai:characters:v1")!),
    ),
  ).toEqual(source.characters);
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem("mortis-ai:conversations:v1")!),
    ),
  ).toEqual(source.history);
  expect(directBackendRequests).toEqual([]);
});
