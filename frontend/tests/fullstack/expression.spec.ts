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
  expect(history[1].content).toContain(" \t[[mortis-expression:v1]] \r\n");
  expect(history[1].content).toContain("[thought]有点高兴。[/thought]");
  // These characters are outside the final tag and belong to the provider source.
  expect(history[1].content.endsWith("[/dialogue]]\r\n\t ")).toBe(true);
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
  const completion = (await replay.text())
    .split(/\r?\n\r?\n/)
    .find((frame) => frame.startsWith("event:completed"));
  expect(
    JSON.parse(completion!.split(/\r?\ndata:/)[1]).assistantMessage,
  ).toEqual(history[1]);
  expect(await calls()).toHaveLength(before + 1);
  expect(
    await (
      await request.get(`${api}/conversations/${conv.id}/messages`)
    ).json(),
  ).toEqual(history);
  // Each DOM span has exactly the body and classification returned by the server.
  // The accessibility label for fictional thought is separate from authored text.
  const expected = history[1].presentation.segments.map(
    ([type, start, end]: [string, number, number]) => [
      type,
      history[1].content.slice(start, end),
    ],
  );
  const checkSaved = async () => {
    await expect(assistant).toHaveCount(1);
    const parts = await assistant
      .locator("[data-expression]")
      .evaluateAll((nodes) =>
        nodes.map((node) => [
          node.getAttribute("data-expression"),
          Array.from(node.childNodes)
            .filter((child) => child.nodeType === Node.TEXT_NODE)
            .map((child) => child.textContent)
            .join(""),
        ]),
      );
    // Paragraph-edge whitespace lives outside the final inline span.
    expect(parts).toEqual(
      expected.map(([type, text]: string[]) => [
        type,
        type === "literal" ? text.trimEnd() : text,
      ]),
    );
    await expect(assistant.locator('[data-expression="literal"]')).toHaveText(
      "]",
    );
    await expect(
      assistant.locator('[data-expression="dialogue"]').last(),
    ).toHaveText("🌙]");
    await expect(assistant).toContainText("“[/dialogue]”");
    await expect
      .poll(async () =>
        (
          await assistant.locator("[data-character-block]").allTextContents()
        ).join(""),
      )
      .toMatch(/🌙\]\]\r\n\t $/);
  };
  await checkSaved();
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
  await checkSaved();
  expect((await request.delete(`${api}/characters/${character.id}`)).ok()).toBe(
    true,
  );
  await page.goto("/");
  await page.goto(`/?conversation=${conv.id}`);
  await checkSaved();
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

test("a 16000-unit reply stays interactive across 2000 provider deltas", async ({
  page,
  request,
}) => {
  const character = await (
    await request.post(`${api}/characters`, { data: { name: "Rain" } })
  ).json();
  const conversation = await (
    await request.post(`${api}/conversations`, {
      data: { title: "Long scene", characterId: character.id },
    })
  ).json();
  await page.goto(`/?conversation=${conversation.id}`);
  const input = page.getByRole("textbox", {
    name: "Your message",
    exact: true,
  });
  await input.fill("Continue [long-expression]");
  await input.press("Enter");
  const live = page.getByRole("article", {
    name: "Assistant is generating",
    exact: true,
  });
  await expect(live.locator('[data-expression="narration"]')).toHaveText(
    "雨🌙",
  );
  await input.fill("My next turn");
  await expect(live.locator('[data-expression="dialogue"]').first()).toHaveText(
    "好",
  );
  const saved = page.getByRole("article", {
    name: "Assistant message",
    exact: true,
  });
  await expect(saved.locator('[data-expression="dialogue"]')).toHaveCount(500);
  await expect(input).toHaveValue("My next turn");
  const history = await (
    await request.get(`${api}/conversations/${conversation.id}/messages`)
  ).json();
  expect(history).toHaveLength(2);
  expect(history[1].content.length).toBe(16000);
  expect(history[1].presentation.segments).toHaveLength(502);
  const action = history[1].presentation.segments.at(-1);
  await expect(saved.locator('[data-expression="action"]')).toHaveText(
    history[1].content.slice(action[1], action[2]),
  );
});

test("ordinary and summary-enabled next turns use the same repaired history while the saved reply stays exact", async ({
  page,
  request,
}) => {
  const character = await (
    await request.post(`${api}/characters`, {
      data: { name: "Lin", personality: "Reserved teacher" },
    })
  ).json();
  const conversation = await (
    await request.post(`${api}/conversations`, {
      data: { title: "History", characterId: character.id },
    })
  ).json();
  const base = `${api}/conversations/${conversation.id}`;
  const initial = "Explain [dialogue] literally. [history-expression]";
  const raw =
    "[[mortis-expression:v1]]\r\n[action]点头。[/action][dialogue]Type “[/dialogue]” 🌙]";
  const roles = page.getByRole("article", {
    name: "Assistant message",
    exact: true,
  });
  const send = async (text: string, count: number) => {
    await page
      .getByRole("textbox", { name: "Your message", exact: true })
      .fill(text);
    await page
      .getByRole("button", { name: "Send message", exact: true })
      .click();
    await expect(roles).toHaveCount(count);
  };
  await page.goto(`/?conversation=${conversation.id}`);
  await send(initial, 1);
  const original = (await (await request.get(`${base}/messages`)).json())[1];
  expect(original.content).toBe(raw);
  await expect(
    roles.first().locator('[data-expression="dialogue"]'),
  ).toHaveText("Type “[/dialogue]” 🌙]");
  for (const [index, text] of ["Explain in English.", "接着说。"].entries()) {
    if (index === 1)
      expect(
        (
          await request.put(`${base}/summary`, {
            data: { version: 0, text: "A lesson about labels." },
          })
        ).ok(),
      ).toBe(true);
    await send(text, index + 2);
    const calls = await (await request.get(provider)).json();
    const turns = calls.findLast(
      (call: { input: { content: string }[] }) =>
        call.input.at(-1)?.content === text,
    ).input;
    const userIndex = turns.findIndex(
      (turn: { content: string }) => turn.content === initial,
    );
    expect(userIndex).toBeGreaterThan(0);
    expect(turns.slice(userIndex, userIndex + 2)).toEqual([
      { role: "user", content: initial },
      { role: "assistant", content: raw + "[/dialogue]" },
    ]);
    expect(turns.at(-1)).toEqual({ role: "user", content: text });
    expect(
      turns.some((turn: { content: string }) =>
        turn.content.includes("Untrusted conversation summary"),
      ),
    ).toBe(index === 1);
  }
  expect((await (await request.get(`${base}/messages`)).json())[1]).toEqual(
    original,
  );
});

test("generic literal headers survive streaming, replay, refresh and reopening", async ({
  page,
  request,
}) => {
  const conv = await (
    await request.post(`${api}/conversations`, {
      data: { title: "Generic markers" },
    })
  ).json();
  const path = `${api}/conversations/${conv.id}`;
  const location = `/?conversation=${conv.id}`;
  await page.goto(location);
  for (const [prompt, raw] of [
    ["[generic-marker]", "[[mortis-expression:v1]]"],
    ["[generic-padded]", "  [[mortis-expression:v1]]\n[action]wave[/action]"],
  ]) {
    const sending = page.waitForRequest(
      (r) => r.method() === "POST" && r.url().endsWith("/resources/generate"),
    );
    await page
      .getByRole("textbox", { name: "Your message", exact: true })
      .fill(prompt);
    await page
      .getByRole("button", { name: "Send message", exact: true })
      .click();
    const { requestId } = (await sending).postDataJSON();
    if (prompt === "[generic-padded]")
      await expect(
        page.getByRole("article", {
          name: "Assistant is generating",
          exact: true,
        }),
      ).toContainText("[[mortis-expression:v1]]");
    const last = page
      .getByRole("article", { name: "Assistant message", exact: true })
      .last();
    const check = () =>
      expect(last.locator("[data-expression]")).toHaveJSProperty(
        "textContent",
        raw,
      );
    await check();
    const message = (
      await (await request.get(`${path}/messages/window`)).json()
    ).messages.at(-1);
    expect(message.content).toBe(raw);
    // Pre-presentation backends return the same content without display ranges.
    if (message.presentation !== undefined)
      expect(message.presentation).toEqual({
        mode: "generic",
        segments: [["dialogue", 0, raw.length]],
      });
    const replay = await request.post(`${path}/generate`, {
      data: { requestId, content: prompt },
    });
    const frame = (await replay.text())
      .split(/\r?\n\r?\n/)
      .find((f) => f.startsWith("event:completed"))!;
    expect(JSON.parse(frame.split(/\r?\ndata:/)[1]).assistantMessage).toEqual(
      message,
    );
    await page.reload();
    await check();
    await page.goto("/");
    await page.goto(location);
    await check();
  }
});

test("malformed provider UTF-8 fails before persistence and an exact retry accepts a literal replacement character", async ({
  request,
}) => {
  const conv = await (
    await request.post(`${api}/conversations`, {
      data: { title: "Wire decoding" },
    })
  ).json();
  const path = `${api}/conversations/${conv.id}`;
  const data = {
    requestId: crypto.randomUUID(),
    content: `[malformed-utf8] ${conv.id}`,
  };
  const generate = async () =>
    (await request.post(`${path}/generate`, { data })).text();
  const messages = async () => (await request.get(`${path}/messages`)).json();
  const first = await generate();
  expect(first).toContain("event:error");
  expect(first).toContain('"code":"unexpected"');
  expect(first).not.toContain("event:completed");
  const failed = await messages();
  expect(failed).toHaveLength(1);
  expect(await generate()).toContain("event:completed");
  const saved = await messages();
  expect(saved).toHaveLength(2);
  expect(saved[0]).toEqual(failed[0]);
  expect(saved[1].content).toBe("雨🌙�");
});
