import { test, expect, api, provider } from "./fixtures";

test("character memories cross chats through shared provider context and remain editable with opt-in extraction", async ({
  page,
  request,
}) => {
  const character = await (
    await request.post(`${api}/characters`, {
      data: {
        name: "Memory companion",
        description: "Quiet",
        personality: "Gentle",
        systemPrompt: "Keep answers brief",
        avatar: "moon",
      },
    })
  ).json();
  const other = await (
    await request.post(`${api}/characters`, {
      data: {
        name: "Other companion",
        description: "",
        personality: "",
        systemPrompt: "",
        avatar: null,
      },
    })
  ).json();
  await page.goto(`/characters/${character.id}/memories`);
  await page.getByRole("button", { name: "Add memory", exact: true }).click();
  const form = page.getByRole("region", { name: "Add memory", exact: true });
  await form
    .getByLabel("Memory content")
    .fill("USER_MEMORY_MARKER: User prefers quiet libraries.");
  await form.getByRole("button", { name: "Add memory", exact: true }).click();
  await expect(
    page.getByText("USER_MEMORY_MARKER: User prefers quiet libraries.", {
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByLabel("Memory extraction mode", { exact: true })
    .selectOption("RULE_BASED");
  await page
    .getByRole("button", { name: "Save memory settings", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await (
            await request.get(
              `${api}/characters/${character.id}/memory-settings`,
            )
          ).json()
        ).autoExtraction,
    )
    .toBe(true);
  await page.reload();
  await expect(
    page.getByLabel("Memory extraction mode", { exact: true }),
  ).toHaveValue("RULE_BASED");
  const newChat = async (id: string) =>
    await (
      await request.post(`${api}/conversations`, {
        data: { title: "Memory chat", characterId: id },
      })
    ).json();
  const send = async (id: string, text: string) => {
    await page.goto(`/?conversation=${id}`);
    const input = page.getByRole("textbox", {
      name: "Your message",
      exact: true,
    });
    await input.fill(text);
    await input.press("Enter");
    await expect(
      page.getByRole("article", { name: "Assistant message", exact: true }),
    ).toHaveCount(1);
    return (await (await request.get(provider)).json()).at(-1);
  };
  const first = await newChat(character.id);
  const payload = await send(first.id, "I like heavy metal.");
  expect(JSON.stringify(payload.input)).toContain("USER_MEMORY_MARKER");
  expect(payload.input.at(-1).content).toBe("I like heavy metal.");
  expect(JSON.stringify(payload.input)).toContain("Gentle");
  await expect
    .poll(
      async () =>
        (
          await (
            await request.get(`${api}/characters/${character.id}/memories`)
          ).json()
        ).filter((m: { source: string }) => m.source === "AUTO").length,
    )
    .toBe(1);
  await page.goto(`/characters/${character.id}/memories`);
  await expect(
    page.getByText("User likes heavy metal music.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Saved memories" }),
  ).toContainText("Automatically extracted");
  const second = await newChat(character.id);
  const secondPayload = await send(second.id, "A different chat");
  expect(JSON.stringify(secondPayload.input)).toContain("USER_MEMORY_MARKER");
  expect(JSON.stringify(secondPayload.input)).toContain(
    "User likes heavy metal music.",
  );
  await page.reload();
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(1);
  const unrelated = await newChat(other.id);
  expect(
    JSON.stringify((await send(unrelated.id, "Unrelated")).input),
  ).not.toContain("USER_MEMORY_MARKER");
  const memories = await (
    await request.get(`${api}/characters/${character.id}/memories`)
  ).json();
  const manual = memories.find(
    (m: { source: string }) => m.source === "MANUAL",
  );
  await request.delete(
    `${api}/characters/${character.id}/memories/${manual.id}`,
  );
  const third = await newChat(character.id);
  expect(
    JSON.stringify((await send(third.id, "After deletion")).input),
  ).not.toContain("USER_MEMORY_MARKER");
});
