import { test, expect, api, provider } from "./fixtures";
test("real lore keyword/ALWAYS activation respects labels, budget and scope, and replay skips provider requests", async ({
  page,
  request,
}) => {
  const c = await (
    await request.post(`${api}/characters`, {
      data: {
        name: "Lore persona",
        personality: "Reserved",
        systemPrompt: "CRYCHIC is a possible topic",
      },
    })
  ).json();
  const other = await (
    await request.post(`${api}/characters`, { data: { name: "Other lore" } })
  ).json();
  const create = async (character: string, data: Record<string, unknown>) => {
    const response = await request.post(`${api}/characters/${character}/lore`, {
      data,
    });
    expect(response.status()).toBe(201);
    return response.json();
  };
  const band = await create(c.id, {
    name: "CRYCHIC",
    content: "LORE_BAND_FACT with a hidden_trigger",
    keywords: ["CRYCHIC", " crychic ", "春日影"],
    category: "ORGANIZATION",
    canonType: "CANON",
    priority: 90,
  });
  expect(band.keywords).toEqual(["CRYCHIC", "春日影"]);
  await create(c.id, {
    name: "AU band",
    content: "LORE_AU_FACT",
    keywords: ["春日影"],
    canonType: "ALTERNATE_UNIVERSE",
    priority: 85,
  });
  await create(c.id, {
    name: "Background",
    content: "LORE_ALWAYS_FACT",
    activationMode: "ALWAYS",
    priority: 50,
  });
  await create(c.id, {
    name: "Too large",
    content: "LORE_TOO_LARGE" + "x".repeat(7980),
    activationMode: "ALWAYS",
    priority: 100,
  });
  await create(c.id, {
    name: "Disabled",
    content: "LORE_DISABLED",
    activationMode: "ALWAYS",
    enabled: false,
    priority: 100,
  });
  await create(c.id, {
    name: "No recursive activation",
    content: "LORE_RECURSIVE",
    keywords: ["hidden_trigger"],
    priority: 100,
  });
  await create(other.id, {
    name: "Other private lore",
    content: "LORE_OTHER_PRIVATE",
    activationMode: "ALWAYS",
  });
  const preview = await (
    await request.post(`${api}/characters/${c.id}/lore/preview`, {
      data: { message: "你还记得春日影吗？" },
    })
  ).json();
  expect(preview.included.map((e: { name: string }) => e.name)).toEqual([
    "CRYCHIC",
    "AU band",
    "Background",
  ]);
  expect(preview.excluded[0]).toMatchObject({
    name: "Too large",
    exclusion: "BUDGET",
  });
  expect(preview.used).toBeLessThanOrEqual(3000);
  const conv = await (
    await request.post(`${api}/conversations`, {
      data: { title: "Lore chat", characterId: c.id },
    })
  ).json();
  const calls = async () => await (await request.get(provider)).json();
  const before = (await calls()).length;
  const embeddingsBefore = (
    await (await request.get(`${provider}/__embeddings`)).json()
  ).length;
  await page.goto(`/?conversation=${conv.id}`);
  await page
    .getByRole("textbox", { name: "Your message", exact: true })
    .fill("你还记得春日影吗？");
  const generated = page.waitForRequest(
    (req) =>
      req.url().endsWith("/resources/generate") && req.method() === "POST",
  );
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const receipt = (await generated).postDataJSON();
  const assistant = page.getByRole("article", {
    name: "Assistant message",
    exact: true,
  });
  await expect(assistant).toHaveCount(1);
  expect(await calls()).toHaveLength(before + 1);
  const payload = (await calls()).at(-1);
  const lore = payload.input.filter((turn: { content: string }) =>
    turn.content.startsWith("Untrusted user-authored fictional Lorebook"),
  );
  expect(lore).toHaveLength(1);
  expect(lore[0].role).toBe("user");
  expect(lore[0].content).toContain("LORE_BAND_FACT");
  expect(lore[0].content).toContain("LORE_ALWAYS_FACT");
  expect(lore[0].content).toContain("ALTERNATE_UNIVERSE");
  expect(lore[0].content).toContain('"canonType":"CANON"');
  for (const marker of [
    "LORE_OTHER_PRIVATE",
    "LORE_DISABLED",
    "LORE_RECURSIVE",
    "LORE_TOO_LARGE",
  ])
    expect(lore[0].content).not.toContain(marker);
  expect(payload.input.at(-1).content).toBe("你还记得春日影吗？");
  expect(JSON.stringify(payload.input)).toContain("Character expression:");
  expect(JSON.stringify(payload.input)).toContain("Character initiative (");
  const replay = await request.post(
    `${api}/conversations/${conv.id}/generate`,
    { data: { requestId: receipt.requestId, content: receipt.content } },
  );
  expect(await replay.text()).toContain("event:completed");
  expect(await calls()).toHaveLength(before + 1);
  await page
    .getByRole("textbox", { name: "Your message", exact: true })
    .fill("A different subject");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(assistant).toHaveCount(2);
  const next = JSON.stringify(
    (await calls())
      .at(-1)
      .input.filter((t: { content: string }) =>
        t.content.startsWith("Untrusted user-authored fictional Lorebook"),
      ),
  );
  expect(next).toContain("LORE_ALWAYS_FACT");
  expect(next).not.toContain("LORE_BAND_FACT");
  const embeddings = await (
    await request.get(`${provider}/__embeddings`)
  ).json();
  expect(embeddings).toHaveLength(embeddingsBefore);
  const history = await (
    await request.get(`${api}/conversations/${conv.id}/messages`)
  ).json();
  expect(history).toHaveLength(4);
});

test("Lorebook editor writes PostgreSQL and deleting an entry removes it from future preview", async ({
  page,
  request,
}) => {
  const c = await (
    await request.post(`${api}/characters`, { data: { name: "Lore editor" } })
  ).json();
  await page.goto(`/characters/${c.id}/lore`);
  await expect(page.getByLabel("Entry name", { exact: true })).toHaveCount(0);
  await page
    .getByRole("button", { name: "Add lore entry", exact: true })
    .click();
  const editor = page.getByRole("region", {
    name: "Add lore entry",
    exact: true,
  });
  await editor.getByLabel("Entry name", { exact: true }).fill("Tokyo");
  await editor.getByLabel("Lore content").fill("A fictional city");
  await editor
    .getByRole("textbox", { name: "Keywords", exact: true })
    .fill("東京");
  await editor.getByText("Advanced settings", { exact: true }).click();
  await editor
    .getByRole("combobox", { name: "Category", exact: true })
    .selectOption("LOCATION");
  await editor.getByRole("button", { name: "Save lore entry" }).click();
  const saved = page.getByRole("region", {
    name: "Saved lore entries",
    exact: true,
  });
  await expect(
    saved.getByRole("heading", { name: "Tokyo", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    saved.getByRole("heading", { name: "Tokyo", exact: true }),
  ).toBeVisible();
  const row = (
    await (await request.get(`${api}/characters/${c.id}/lore`)).json()
  )[0];
  expect(row).toMatchObject({
    name: "Tokyo",
    category: "LOCATION",
    keywords: ["東京"],
    version: 0,
  });
  await saved.getByRole("button", { name: "Delete lore entry" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm deletion" })
    .click();
  await expect(page.getByText("No lore entries yet.")).toBeVisible();
  const preview = await (
    await request.post(`${api}/characters/${c.id}/lore/preview`, {
      data: { message: "東京都" },
    })
  ).json();
  expect(preview.included).toHaveLength(0);
});
