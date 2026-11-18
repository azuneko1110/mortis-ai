import { test, expect, api, provider } from "./fixtures";
test("initiative persists in the editor and reaches the provider once per turn at every level", async ({
  page,
  request,
}) => {
  const created = await request.post(`${api}/characters`, {
    data: {
      name: "Initiative companion",
      personality: "Quiet and reserved",
      systemPrompt: "Use brief observations",
    },
  });
  expect(created.status()).toBe(201);
  const character = await created.json();
  expect(character.initiative).toBe("MEDIUM");
  const calls = async () =>
    (await (await request.get(provider)).json()) as {
      input: { role: string; content: string }[];
    }[];
  for (const level of ["LOW", "MEDIUM", "HIGH"]) {
    await page.goto(`/characters/${character.id}/edit`);
    await page.locator('[role="tab"][id$="-tab-behavior"]').click();
    await page
      .getByRole("combobox", { name: "Character Initiative" })
      .selectOption(level);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Initiative companion", exact: true }),
    ).toBeVisible();
    expect(
      (await (await request.get(`${api}/characters/${character.id}`)).json())
        .initiative,
    ).toBe(level);
    await page.goto(`/characters/${character.id}/edit`);
    await page.locator('[role="tab"][id$="-tab-behavior"]').click();
    await expect(
      page.getByRole("combobox", { name: "Character Initiative" }),
    ).toHaveValue(level);
    const conv = await (
      await request.post(`${api}/conversations`, {
        data: { title: "Initiative test", characterId: character.id },
      })
    ).json();
    const before = (await calls()).length;
    await page.goto(`/?conversation=${conv.id}`);
    const boundary = "Just answer my question. Don't bring that up again.";
    await page
      .getByRole("textbox", { name: "Your message", exact: true })
      .fill(boundary);
    await page
      .getByRole("button", { name: "Send message", exact: true })
      .click();
    await expect(
      page.getByRole("article", { name: "Assistant message", exact: true }),
    ).toHaveCount(1);
    const after = await calls();
    expect(after).toHaveLength(before + 1);
    const payload = after.at(-1)!;
    const guidance = payload.input.filter((t) =>
      t.content.includes("Character initiative ("),
    );
    expect(guidance).toHaveLength(1);
    expect(guidance[0].content).toContain(`Character initiative (${level})`);
    expect(JSON.stringify(payload.input)).toContain("Quiet and reserved");
    expect(JSON.stringify(payload.input)).toContain("Use brief observations");
    expect(guidance[0].content).toContain("never revive rejected topics");
    expect(payload.input.at(-1)?.content).toBe(boundary);
    const receipt = await (
      await request.get(`${api}/conversations/${conv.id}/messages`)
    ).json();
    expect(receipt).toHaveLength(2);
  }
});
