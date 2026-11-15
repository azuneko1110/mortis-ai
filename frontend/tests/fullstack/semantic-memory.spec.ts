import { test, expect } from "@playwright/test";

test("semantic retrieval recalls older relevant memories, falls back on embedding outages and honors deletion", async ({
  page,
  request,
}) => {
  const api = "http://127.0.0.1:8089/api/v1";
  const character = await (
    await request.post(`${api}/characters`, {
      data: {
        name: "Semantic companion",
        description: "",
        personality: "Kind",
        systemPrompt: "Brief",
        avatar: "moon",
      },
    })
  ).json();
  const base = `${api}/characters/${character.id}`;
  const old = await (
    await request.post(`${base}/memories`, {
      data: {
        category: "USER_PREFERENCE",
        content: "OLD_COFFEE_MARKER: Prefers low-acidity coffee.",
      },
    })
  ).json();
  for (let i = 0; i < 10; i++)
    await request.post(`${base}/memories`, {
      data: {
        category: "OTHER",
        content: `RECENT_ART_${i}: Enjoys painting landscapes.`,
      },
    });
  await expect
    .poll(
      async () =>
        (await (await request.get(`${base}/memory-capabilities`)).json())
          .indexed,
    )
    .toBe(11);
  const beforeBackfill = (
    await (await request.get("http://127.0.0.1:4198/__embeddings")).json()
  ).length;
  await page.goto(`/characters/${character.id}/memories`);
  await page
    .getByRole("button", { name: "Index next 10 memories", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Index next 10 memories", exact: true }),
  ).toBeEnabled();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(
    (await (await request.get("http://127.0.0.1:4198/__embeddings")).json())
      .length,
  ).toBe(beforeBackfill);
  const chat = async (text: string) => {
    const conversation = await (
      await request.post(`${api}/conversations`, {
        data: { title: "Semantic recall", characterId: character.id },
      })
    ).json();
    await page.goto(`/?conversation=${conversation.id}`);
    await page
      .getByRole("textbox", { name: "Your message", exact: true })
      .fill(text);
    await page
      .getByRole("button", { name: "Send message", exact: true })
      .click();
    await expect(
      page.getByRole("article", { name: "Assistant message", exact: true }),
    ).toHaveCount(1);
    return (await (await request.get("http://127.0.0.1:4198")).json()).at(-1);
  };
  const relevant = await chat("What coffee should we brew?");
  expect(JSON.stringify(relevant.input)).toContain("OLD_COFFEE_MARKER");
  expect(JSON.stringify(relevant.input)).not.toContain("RECENT_ART_");
  await page.reload();
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(1);
  const fallback = await chat("coffee [embedding-failure]");
  expect(JSON.stringify(fallback.input)).toContain("RECENT_ART_");
  await request.delete(`${base}/memories/${old.id}`);
  const after = await chat("What coffee should we brew now?");
  expect(JSON.stringify(after.input)).not.toContain("OLD_COFFEE_MARKER");
  expect(JSON.stringify(after.input)).not.toContain("RECENT_ART_");
});
test("LLM extraction is explicit, grounded, checkpointed and uses the selected chat provider", async ({
  page,
  request,
}) => {
  const api = "http://127.0.0.1:8089/api/v1";
  const character = await (
    await request.post(`${api}/characters`, {
      data: {
        name: "Extraction companion",
        description: "",
        personality: "Kind",
        systemPrompt: "Brief",
        avatar: null,
      },
    })
  ).json();
  const base = `${api}/characters/${character.id}`;
  await page.goto(`/characters/${character.id}/memories`);
  await page
    .getByLabel("Memory extraction mode", { exact: true })
    .selectOption("LLM_ASSISTED");
  await page
    .getByRole("button", { name: "Save memory settings", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await (await request.get(`${base}/memory-settings`)).json())
          .extractionMode,
    )
    .toBe("LLM_ASSISTED");
  const before = (
    await (await request.get("http://127.0.0.1:4198")).json()
  ).filter((r: { text?: unknown }) => r.text).length;
  const conversation = await (
    await request.post(`${api}/conversations`, {
      data: { title: "Extract", characterId: character.id },
    })
  ).json();
  await page.goto(`/?conversation=${conversation.id}`);
  await page
    .getByRole("textbox", { name: "Your message", exact: true })
    .fill("I enjoy painting landscapes.");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(1);
  expect(
    (await (await request.get("http://127.0.0.1:4198")).json()).filter(
      (r: { text?: unknown }) => r.text,
    ),
  ).toHaveLength(before);
  await page.goto(`/characters/${character.id}/memories`);
  await page
    .getByRole("button", { name: "Extract memories now", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await (await request.get(`${base}/memory-capabilities`)).json())
          .jobs[0]?.status,
    )
    .toBe("completed");
  await page
    .getByRole("button", { name: "Refresh status", exact: true })
    .click();
  await expect(
    page.getByText("I enjoy painting landscapes.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Saved memories" }),
  ).toContainText("Automatically extracted");
  const capabilities = await (
    await request.get(`${base}/memory-capabilities`)
  ).json();
  const job = capabilities.jobs[0];
  expect(
    (
      await request.post(`${base}/memory-extractions`, {
        data: { requestId: job.id },
      })
    ).status(),
  ).toBe(202);
  expect(
    (
      await request.post(`${base}/memory-extractions`, {
        data: { requestId: crypto.randomUUID() },
      })
    ).status(),
  ).toBe(400);
  const extractionCalls = (
    await (await request.get("http://127.0.0.1:4198")).json()
  ).filter((r: { text?: unknown }) => r.text);
  expect(extractionCalls).toHaveLength(before + 1);
  expect(extractionCalls.at(-1).text.format.strict).toBe(true);
  expect(extractionCalls.at(-1).max_output_tokens).toBeLessThanOrEqual(768);
});
