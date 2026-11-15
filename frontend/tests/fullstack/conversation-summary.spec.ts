import { test, expect } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";
const api = "http://127.0.0.1:8089/api/v1";
async function create(request: APIRequestContext) {
  return await (
    await request.post(`${api}/conversations`, {
      data: { title: "Long-running summary", characterId: null },
    })
  ).json();
}
async function send(
  page: Page,
  request: APIRequestContext,
  id: string,
  text: string,
) {
  const count = (
    await (await request.get(`${api}/conversations/${id}/messages`)).json()
  ).filter((m: { role: string }) => m.role === "ASSISTANT").length;
  await page.goto(`/?conversation=${id}`);
  await page
    .getByRole("textbox", { name: "Your message", exact: true })
    .fill(text);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(count + 1);
  return (await (await request.get("http://127.0.0.1:4198")).json()).at(-1);
}
const calls = async (request: APIRequestContext) =>
  (await (await request.get("http://127.0.0.1:4198")).json()).filter(
    (r: {
      text?: {
        format?: { schema?: { properties?: { highlights?: unknown } } };
      };
    }) => r.text?.format?.schema?.properties?.highlights,
  );
test("rolling summaries advance complete-turn coverage and preserve older highlights without raw overlap", async ({
  page,
  request,
}) => {
  const c = await create(request),
    base = `${api}/conversations/${c.id}`,
    before = (await calls(request)).length;
  for (const text of [
    "OLDEST_LIBRARY_PLAN: We planned a quiet library visit.",
    "We chose the garden as our second destination.",
    "MIDDLE_STORY_PLAN: We agreed to finish the story.",
    "We kept the ending unresolved.",
  ])
    await send(page, request, c.id, text);
  expect(await calls(request)).toHaveLength(before);
  await page.getByRole("banner").locator("summary").click();
  await page
    .getByRole("link", { name: "Conversation summary", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Generate summary now", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await (await request.get(`${base}/summary-generations`)).json())[0]
          ?.status,
    )
    .toBe("completed");
  let summary = await (await request.get(`${base}/summary`)).json();
  expect(summary.coveredMessageCount).toBe(4);
  expect(summary.text).toContain("OLDEST_LIBRARY_PLAN");
  const firstCursor = summary.coveredThrough;
  const jobs = await (await request.get(`${base}/summary-generations`)).json();
  expect(
    (
      await request.post(`${base}/summary-generations`, {
        data: { requestId: jobs[0].id },
      })
    ).status(),
  ).toBe(202);
  expect(await calls(request)).toHaveLength(before + 1);
  const payload = await send(
    page,
    request,
    c.id,
    "We continued the recent discussion.",
  );
  expect(JSON.stringify(payload.input)).toContain(
    "Untrusted conversation summary",
  );
  expect(JSON.stringify(payload.input)).toContain("OLDEST_LIBRARY_PLAN");
  expect(
    payload.input.some(
      (t: { content: string }) =>
        t.content === "OLDEST_LIBRARY_PLAN: We planned a quiet library visit.",
    ),
  ).toBe(false);
  await send(page, request, c.id, "We considered another recent topic.");
  await page.goto(`/conversations/${c.id}/summary`);
  await page
    .getByRole("button", { name: "Generate summary now", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await (await request.get(`${base}/summary`)).json())
          .coveredMessageCount,
    )
    .toBe(8);
  summary = await (await request.get(`${base}/summary`)).json();
  expect(summary.coveredThrough).toBeGreaterThan(firstCursor);
  expect(summary.text).toContain("OLDEST_LIBRARY_PLAN");
  expect(summary.text).toContain("MIDDLE_STORY_PLAN");
  const generationCalls = await calls(request);
  expect(generationCalls).toHaveLength(before + 2);
  const incremental = JSON.parse(generationCalls.at(-1).input.at(-1).content);
  expect(incremental.completedTurns).toHaveLength(2);
  expect(JSON.stringify(incremental.completedTurns)).not.toContain(
    "OLDEST_LIBRARY_PLAN",
  );
  expect(incremental.previousSummary).toContain("OLDEST_LIBRARY_PLAN");
  await send(page, request, c.id, "Continue the story naturally.");
  await page.reload();
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(7);
  expect(
    (
      await request.put(`${base}/summary`, {
        data: { version: summary.version, text: "Manual continuity note" },
      })
    ).status(),
  ).toBe(200);
  summary = await (await request.get(`${base}/summary`)).json();
  expect(summary.coveredMessageCount).toBe(8);
  await request.put(`${base}/summary-settings`, {
    data: { version: summary.version, mode: "OFF" },
  });
  const disabled = await send(
    page,
    request,
    c.id,
    "The summary is disabled for this turn.",
  );
  expect(JSON.stringify(disabled.input)).not.toContain(
    "Untrusted conversation summary",
  );
  const count = (await (await request.get(`${base}/messages`)).json()).length;
  await page.goto(`/conversations/${c.id}/summary`);
  await page
    .getByRole("button", { name: "Clear summary", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm clear", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect(
    (await (await request.get(`${base}/summary`)).json()).coveredMessageCount,
  ).toBe(0);
  expect(await (await request.get(`${base}/messages`)).json()).toHaveLength(
    count,
  );
  expect(await calls(request)).toHaveLength(before + 2);
  const other = await create(request);
  expect(
    (
      await (
        await request.get(`${api}/conversations/${other.id}/summary`)
      ).json()
    ).text,
  ).toBe("");
  const isolated = await send(
    page,
    request,
    other.id,
    "A separate conversation",
  );
  expect(JSON.stringify(isolated.input)).not.toContain("OLDEST_LIBRARY_PLAN");
});
test("a delayed summary cannot restore text after an explicit clear", async ({
  page,
  request,
}) => {
  const c = await create(request),
    base = `${api}/conversations/${c.id}`;
  for (const text of [
    "An older plan. [summary-delay]",
    "A second older plan.",
    "A recent topic.",
    "The most recent topic.",
  ])
    await send(page, request, c.id, text);
  await request.put(`${base}/summary`, {
    data: { version: 0, text: "Existing manual note" },
  });
  expect(
    (
      await request.post(`${base}/summary-generations`, {
        data: { requestId: crypto.randomUUID() },
      })
    ).status(),
  ).toBe(202);
  await expect
    .poll(
      async () =>
        (await (await request.get(`${base}/summary-generations`)).json())[0]
          ?.status,
    )
    .toBe("running");
  const view = await (await request.get(`${base}/summary`)).json();
  expect(
    (
      await request.delete(`${base}/summary`, {
        data: { version: view.version },
      })
    ).status(),
  ).toBe(200);
  await expect
    .poll(
      async () =>
        (await (await request.get(`${base}/summary-generations`)).json())[0]
          ?.status,
    )
    .toBe("stale");
  const after = await (await request.get(`${base}/summary`)).json();
  expect(after.text).toBe("");
  expect(after.coveredThrough).toBe(0);
  expect(await (await request.get(`${base}/messages`)).json()).toHaveLength(8);
});
