import { test, expect, api, provider } from "./fixtures";
test("persisted provider replies are searchable and exportable without extra inference or changed receipts", async ({
  page,
  request,
}) => {
  const c = await (
    await request.post(`${api}/conversations`, {
      data: { title: "Archive provider chat" },
    })
  ).json();
  const calls = async () => await (await request.get(provider)).json();
  const before = (await calls()).length;
  await page.goto(`/?conversation=${c.id}`);
  await page
    .getByRole("textbox", { name: "Your message", exact: true })
    .fill("Archive this 中文 日本語");
  const generated = page.waitForRequest(
    (req) =>
      req.url().endsWith("/resources/generate") && req.method() === "POST",
  );
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const receipt = (await generated).postDataJSON();
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(1);
  const messages = await (
    await request.get(`${api}/conversations/${c.id}/messages`)
  ).json();
  const assistant = messages.find(
    (m: { role: string }) => m.role === "ASSISTANT",
  );
  const response = await request.get(`${api}/messages/search`, {
    params: {
      q: assistant.content.slice(0, 15),
      scope: "CURRENT_CONVERSATION",
      conversationId: c.id,
    },
  });
  expect(response.ok()).toBe(true);
  const hits = (await response.json()).results;
  expect(hits.map((h: { messageId: string }) => h.messageId)).toContain(
    assistant.id,
  );
  await page.goto(`/?conversation=${c.id}&message=${assistant.id}`);
  await expect(
    page.locator(`[data-message-id="${assistant.id}"]`),
  ).toBeFocused();
  for (const format of ["json", "markdown"]) {
    const file = await request.get(
      `${api}/conversations/${c.id}/export?format=${format}`,
    );
    expect(file.ok()).toBe(true);
    const relay = await request.get(
      `/resources/conversations/${c.id}/export?format=${format}`,
    );
    expect(relay.status()).toBe(200);
    expect(relay.headers()["content-disposition"]).toContain("attachment");
    expect(relay.headers()["cache-control"]).toContain("no-store");
    const relayText = await relay.text();
    if (format === "json") {
      const relayed = JSON.parse(relayText),
        direct = await file.json();
      expect(typeof relayed.exportedAt).toBe("string");
      expect({ ...relayed, exportedAt: null }).toEqual({
        ...direct,
        exportedAt: null,
      });
    } else {
      expect(relayText).toContain(assistant.content);
      expect(relayText).toContain("Archive this 中文 日本語");
    }
    expect(file.headers()["cache-control"]).toBe("no-store");
    const text = await file.text();
    expect(text).toContain("Archive this 中文 日本語");
    expect(text).not.toContain("PRIVATE_REASONING_NOT_VISIBLE");
    if (format === "json")
      expect(
        JSON.parse(text).messages.map((m: { content: string }) => m.content),
      ).toEqual(messages.map((m: { content: string }) => m.content));
    else expect(text).toContain(assistant.content);
  }
  const replay = await request.post(`${api}/conversations/${c.id}/generate`, {
    data: { requestId: receipt.requestId, content: receipt.content },
  });
  expect(await replay.text()).toContain("event:completed");
  expect(await calls()).toHaveLength(before + 1);
});
