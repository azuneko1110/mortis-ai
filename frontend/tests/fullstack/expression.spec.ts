import { test, expect, api, provider } from "./fixtures";
test("structured expression streams split tags, survives refresh and settings changes, and replays without inference", async ({
  page,
  request,
}) => {
  const character = await (
    await request.post(`${api}/characters`, {
      data: {
        name: "Expression companion",
        personality: "Quiet and reserved",
        expressionStyle: "LIGHT_NOVEL",
        responseLength: "DETAILED",
        internalMonologueEnabled: true,
      },
    })
  ).json();
  const conv = await (
    await request.post(`${api}/conversations`, {
      data: { title: "Expression scene", characterId: character.id },
    })
  ).json();
  await page.goto(`/?conversation=${conv.id}`);
  const calls = async () => await (await request.get(provider)).json();
  const before = (await calls()).length;
  const input = page.getByRole("textbox", {
    name: "Your message",
    exact: true,
  });
  await input.fill("Continue this scene [expression-check]");
  const generated = page.waitForRequest(
    (req) =>
      req.url().endsWith("/resources/generate") && req.method() === "POST",
  );
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const receipt = (await generated).postDataJSON();
  const streaming = page.getByRole("article", {
    name: "Assistant is generating",
    exact: true,
  });
  await expect(streaming.locator('[data-expression="action"]')).toContainText(
    "轻轻",
  );
  const assistant = page.getByRole("article", {
    name: "Assistant message",
    exact: true,
  });
  await expect(assistant).toHaveCount(1);
  for (const [type, text] of [
    ["dialogue", "你好"],
    ["action", "轻轻放下吉他"],
    ["thought", "有点高兴"],
    ["narration", "灯光柔和"],
  ])
    await expect(
      assistant.locator(`[data-expression="${type}"]`).first(),
    ).toContainText(text);
  await expect(assistant.locator("img,script,a")).toHaveCount(0);
  await expect(assistant).not.toContainText("PRIVATE_REASONING_NOT_VISIBLE");
  const selected = await assistant.evaluate((node) => {
    const selection = window.getSelection()!;
    selection.selectAllChildren(node);
    return selection.toString();
  });
  expect(selected).toContain("轻轻放下吉他");
  expect(selected).not.toContain("[action]");
  const history = await (
    await request.get(`${api}/conversations/${conv.id}/messages`)
  ).json();
  expect(history).toHaveLength(2);
  expect(history[1].content).toContain("[[mortis-expression:v1]]\n");
  expect(history[1].content).toContain("[thought]有点高兴。[/thought]");
  // These characters are outside the final tag and belong to the provider source.
  expect(history[1].content.endsWith("[/dialogue]\r\n\t ")).toBe(true);
  expect(history[1].content).not.toContain("PRIVATE_REASONING_NOT_VISIBLE");
  expect(await calls()).toHaveLength(before + 1);
  const payload = (await calls()).at(-1);
  expect(JSON.stringify(payload.input)).toContain(
    "style=LIGHT_NOVEL; length=DETAILED; fictional internal monologue=ON",
  );
  expect(JSON.stringify(payload.input)).toContain("Quiet and reserved");
  const replay = await request.post(
    `${api}/conversations/${conv.id}/generate`,
    { data: { requestId: receipt.requestId, content: receipt.content } },
  );
  expect(replay.status()).toBe(200);
  expect(await replay.text()).toContain("event:completed");
  expect(await calls()).toHaveLength(before + 1);
  expect(
    await (
      await request.get(`${api}/conversations/${conv.id}/messages`)
    ).json(),
  ).toEqual(history);
  await request.put(`${api}/characters/${character.id}`, {
    data: {
      name: character.name,
      expressionStyle: "DIALOGUE",
      responseLength: "SHORT",
      internalMonologueEnabled: false,
    },
  });
  await page.reload();
  await expect(assistant.locator('[data-expression="thought"]')).toContainText(
    "有点高兴",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("Stop discards partial expression; Retry resets parsing and saves one assistant without thought when disabled", async ({
  page,
  request,
}) => {
  const c = await (
    await request.post(`${api}/characters`, {
      data: {
        name: "Quiet roleplay",
        expressionStyle: "ROLEPLAY",
        responseLength: "SHORT",
        internalMonologueEnabled: false,
      },
    })
  ).json();
  const conv = await (
    await request.post(`${api}/conversations`, {
      data: { title: "Stop roleplay", characterId: c.id },
    })
  ).json();
  await page.goto(`/?conversation=${conv.id}`);
  await page
    .getByRole("textbox", { name: "Your message", exact: true })
    .fill("A brief action [expression-check]");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(
    page
      .getByRole("article", { name: "Assistant is generating", exact: true })
      .locator('[data-expression="dialogue"]')
      .filter({ hasText: "你好" }),
  ).toContainText("你好");
  await page
    .getByRole("button", { name: "Stop generating", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Retry response", exact: true }),
  ).toBeVisible();
  expect(
    await (
      await request.get(`${api}/conversations/${conv.id}/messages`)
    ).json(),
  ).toHaveLength(1);
  await page
    .getByRole("button", { name: "Retry response", exact: true })
    .click();
  const assistant = page.getByRole("article", {
    name: "Assistant message",
    exact: true,
  });
  await expect(assistant).toHaveCount(1);
  await expect(assistant.locator('[data-expression="action"]')).toContainText(
    "轻轻放下吉他",
  );
  await expect(assistant.locator('[data-expression="thought"]')).toHaveCount(0);
  expect(
    await (
      await request.get(`${api}/conversations/${conv.id}/messages`)
    ).json(),
  ).toHaveLength(2);
});

test("empty character output keeps the user turn and retries once into narration", async ({
  page,
  request,
}) => {
  const character = await (
    await request.post(`${api}/characters`, { data: { name: "Rain" } })
  ).json();
  const conv = await (
    await request.post(`${api}/conversations`, {
      data: { title: "Rain scene", characterId: character.id },
    })
  ).json();
  const input = `Continue [empty-expression] ${conv.id}`;
  const history = async () =>
    (await request.get(`${api}/conversations/${conv.id}/messages`)).json();
  const attempts = async () => {
    const calls = await (await request.get(provider)).json();
    return calls.filter(
      (call: { input: { content: string }[] }) =>
        call.input.at(-1)?.content === input,
    ).length;
  };
  await page.goto(`/?conversation=${conv.id}`);
  await page
    .getByRole("textbox", { name: "Your message", exact: true })
    .fill(input);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const retry = page.getByRole("button", {
    name: "Retry response",
    exact: true,
  });
  await expect(retry).toBeVisible();
  const failedHistory = await history();
  expect(failedHistory).toHaveLength(1);
  const [user] = failedHistory;
  expect(user.content).toBe(input);
  expect(await attempts()).toBe(1);

  await retry.click();
  const assistant = page.getByRole("article", {
    name: "Assistant message",
    exact: true,
  });
  await expect(assistant.locator('[data-expression="narration"]')).toHaveText(
    "雨停了。",
  );
  expect(await history()).toEqual([
    user,
    expect.objectContaining({
      content: "[[mortis-expression:v1]]\n[narration]雨停了。[/narration]\r\n",
    }),
  ]);
  expect(await attempts()).toBe(2);
});
