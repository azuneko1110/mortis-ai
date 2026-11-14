import { test, expect } from "@playwright/test";

test("real SSE relay uses stored persona, streams incrementally, stops, and retries one persisted turn", async ({
  page,
  request,
}) => {
  const api = "http://127.0.0.1:8089/api/v1";
  const character = await (
    await request.post(`${api}/characters`, {
      data: {
        name: "Stream Persona",
        description: "Calm",
        personality: "Answer gently in Chinese",
        systemPrompt: "Prefer brief answers",
        avatar: "moon",
      },
    })
  ).json();
  const conversation = await (
    await request.post(`${api}/conversations`, {
      data: { title: "Streaming test", characterId: character.id },
    })
  ).json();
  await page.goto(`/?conversation=${conversation.id}`);
  const input = page.getByRole("textbox", {
    name: "Your message",
    exact: true,
  });
  await input.fill("Current [stream-check]");
  await input.press("Enter");
  await expect(
    page.getByRole("article", { name: "Assistant is generating", exact: true }),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText(
    "PRIVATE_REASONING_NOT_VISIBLE",
  );
  const payloads = await (await request.get("http://127.0.0.1:4198")).json();
  const payload = payloads.at(-1);
  expect(payload.stream).toBe(true);
  expect(payload.store).toBe(false);
  expect(
    payload.input.find(
      (item: { role: string; content: string }) =>
        ["system", "developer"].includes(item.role) &&
        item.content.includes("Answer gently in Chinese"),
    ).content,
  ).toContain("Answer gently in Chinese");
  expect(
    payload.input.filter(
      (item: { content: string }) => item.content === "Current [stream-check]",
    ),
  ).toHaveLength(1);
  await page
    .getByRole("button", { name: "Stop generating", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Retry response", exact: true }),
  ).toBeVisible();
  expect(
    await (
      await request.get(`${api}/conversations/${conversation.id}/messages`)
    ).json(),
  ).toHaveLength(1);
  await page
    .getByRole("button", { name: "Retry response", exact: true })
    .click();
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(1);
  await expect(page.locator("body")).not.toContainText(
    "PRIVATE_REASONING_NOT_VISIBLE",
  );
  const history = await (
    await request.get(`${api}/conversations/${conversation.id}/messages`)
  ).json();
  expect(JSON.stringify(history)).not.toContain(
    "PRIVATE_REASONING_NOT_VISIBLE",
  );
  expect(history.map((item: { role: string }) => item.role)).toEqual([
    "USER",
    "ASSISTANT",
  ]);
  await page.reload();
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(1);
});
