import {
  test,
  expect,
  input,
  assistantMessages,
  userMessages,
  setLanguage,
} from "./fixtures";
import type { Locator, Page } from "@playwright/test";
const api = "http://127.0.0.1:4199";
async function chat(page: Page, character = true) {
  const card = character
    ? await (
        await page.request.post(`${api}/__seed/api/v1/characters`, {
          data: { name: "Narrator", expressionStyle: "ROLEPLAY" },
        })
      ).json()
    : null;
  return (
    await page.request.post(`${api}/__seed/api/v1/conversations`, {
      data: { title: "Narration", characterId: card?.id ?? null },
    })
  ).json();
}
async function message(
  page: Page,
  id: string,
  content: string,
  role = "ASSISTANT",
) {
  await page.request.post(`${api}/__seed/api/v1/conversations/${id}/messages`, {
    data: { role, content },
  });
}
// Browser-only presentation checks; exhaustive parsing and separator cases live in
// character-blocks, expression and expression-final-recovery unit tests.
async function expectCharacterPresentation(scope: Locator) {
  for (const block of await scope.locator("[data-character-block]").all()) {
    const narrative =
      (await block.getAttribute("data-character-block")) === "narration";
    await expect(block).toHaveCSS(
      "font-style",
      narrative ? "italic" : "normal",
    );
    if (narrative)
      await expect(block).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    expect(await block.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
  }
}

for (const theme of ["light", "dark"] as const) {
  test(`character history preserves blocks, safe text and mobile readability in ${theme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    const conversation = await chat(page);
    const raw =
      "*奏稍稍皱了皱眉。*\n\n「哈？」\n\nWe can take our time.\n\n*She smiles. 彼女は笑う。🌙*\n\nHello again.\n\n*One final action.*\n\nGoodbye.";
    const long =
      "*She demonstrates the fingering.*\n\n「" +
      "别死命按。食指侧一点，用硬的那一侧，贴着品丝。".repeat(35) +
      "」\n\n" +
      "unbroken".repeat(60);
    const contents = [
      raw,
      "Normal *inline emphasis* and **bold**.\n\n```\n\n*code*\n\n```\n\n*<img src=x onerror=alert(1)>*",
      "[[mortis-expression:v1]]\n[action]A small wave.[/action][thought]Maybe this helps.[/thought][narration]The room is quiet.[/narration][dialogue]Hello.[/dialogue]",
      "Hello. こんにちは。",
      "[[mortis-expression:v1]]\n[dialogue]\nHello. こんにちは。\n[/dialogue]",
      long,
      "*Only narration. 彼女は笑う。*",
    ];
    for (const content of contents)
      await message(page, conversation.id, content);
    const user =
      "*User text stays literal* [dialogue]quoted[/dialogue]\n谢谢！";
    await message(page, conversation.id, user, "USER");
    await page.goto(`/?conversation=${conversation.id}`);
    const messages = assistantMessages(page);
    const first = messages.first();
    const blocks = first.locator("[data-character-block]");
    await expect(messages).toHaveCount(contents.length);
    expect(
      await blocks.evaluateAll((nodes) =>
        nodes.map((el) => el.getAttribute("data-character-block")),
      ),
    ).toEqual([
      "narration",
      "dialogue",
      "narration",
      "dialogue",
      "narration",
      "dialogue",
    ]);
    expect((await blocks.allTextContents()).join("")).toBe(
      raw.replaceAll("*", ""),
    );
    await expect(
      first.locator('[data-expression="narration"]').first(),
    ).toHaveText("奏稍稍皱了皱眉。");
    await expect(
      first.locator(".character-bubble").first().locator("p"),
    ).toHaveText(["「哈？」", "We can take our time."]);
    await expect(
      first.locator('[data-expression="narration"]').first(),
    ).toHaveCSS("white-space", "pre-wrap");
    await expect(messages.nth(1)).toContainText(
      "Normal *inline emphasis* and **bold**.",
    );
    await expect(messages.nth(1)).toContainText("*code*");
    await expect(messages.nth(1).locator("img,script,a")).toHaveCount(0);
    await expect(
      messages.nth(1).locator('[data-expression="narration"]'),
    ).toHaveText("<img src=x onerror=alert(1)>");
    await expect(messages.nth(2).locator(".character-narration")).toHaveCount(
      3,
    );
    await expect(messages.nth(2).locator(".character-bubble")).toHaveCount(1);
    for (const type of ["action", "thought", "narration", "dialogue"])
      await expect(
        messages.nth(2).locator(`[data-expression="${type}"]`),
      ).toBeVisible();
    await expect(messages.nth(2)).not.toContainText(
      /\[\[mortis-expression:v1\]\]|\[\/?(?:action|thought|narration|dialogue)\]/,
    );
    for (const index of [3, 4]) {
      await expect(
        messages.nth(index).locator(".character-bubble"),
      ).toHaveCount(1);
      await expect(messages.nth(index).locator("p")).toHaveText([
        "Hello. こんにちは。",
      ]);
    }
    expect(
      (
        await messages
          .nth(5)
          .locator("[data-character-block]")
          .allTextContents()
      ).join(""),
    ).toBe(long.replaceAll("*", ""));
    await expect(messages.nth(6).locator(".character-bubble")).toHaveCount(0);
    await expect(
      messages.nth(6).locator('[data-expression="narration"]'),
    ).toHaveText("Only narration. 彼女は笑う。");
    expect(
      await userMessages(page).locator(".message-bubble").textContent(),
    ).toBe(user);
    await expect(userMessages(page).locator("[data-expression]")).toHaveCount(
      0,
    );

    // Blocks remain one saved message with one timestamp, not extra chat rows.
    const rows = page.getByRole("log").locator("[data-message-id]");
    await expect(rows).toHaveCount(contents.length + 1);
    const ids = await rows.evaluateAll((nodes) =>
      nodes.map((el) => el.getAttribute("data-message-id")),
    );
    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    for (const item of await messages.all()) {
      await expect(item.locator("time")).toHaveCount(1);
      await expect(item.locator("time")).toHaveAttribute("datetime", /T/);
    }
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(input(page)).toHaveAttribute(
        "placeholder",
        "Message Narrator…",
      );
      await expect(
        page.getByRole("region", { name: "Chat character", exact: true }),
      ).toContainText("Narrator");
      await expect(
        page.getByRole("form", { name: "Message composer", exact: true }),
      ).toBeInViewport();
      await expectCharacterPresentation(messages);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
    const presentation = await messages
      .locator("[data-character-block]")
      .allTextContents();
    await page.reload();
    await expect(messages.locator("[data-character-block]")).toHaveText(
      presentation,
    );
    const stored = await (
      await page.request.get(
        `${api}/__seed/api/v1/conversations/${conversation.id}/messages`,
      )
    ).json();
    expect(stored.map((item: { content: string }) => item.content)).toEqual([
      ...contents,
      user,
    ]);
    await setLanguage(page, "zh-CN");
    await expect(
      page.getByRole("textbox", { name: "你的消息", exact: true }),
    ).toHaveAttribute("placeholder", "给Narrator发消息…");
  });
}

test("generic assistant replies do not opt into narration styling", async ({
  page,
}) => {
  const conversation = await chat(page, false);
  await message(page, conversation.id, "*Not a character response*\n\nHello.");
  await page.goto(`/?conversation=${conversation.id}`);
  await expect(assistantMessages(page)).toContainText(
    "*Not a character response*",
  );
  await expect(
    assistantMessages(page).locator('[data-expression="narration"]'),
  ).toHaveCount(0);
});

test("incomplete narration streams literally and completed history uses the same presentation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  const conversation = await chat(page);
  await page.goto(`/?conversation=${conversation.id}`);
  await input(page).fill("Continue");
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "Stop generating", exact: true }),
  ).toBeInViewport();
  expect(
    await page
      .locator(".chat-composer")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  const stream = page.getByRole("article", {
    name: "Assistant is generating",
    exact: true,
  });
  await page.request.post(`${api}/__delta`, { data: { text: "*她微笑" } });
  await expect(stream).toContainText("*她微笑");
  await expect(stream.locator('[data-expression="narration"]')).toHaveCount(0);
  await page.request.post(`${api}/__delta`, {
    data: { text: "。*\n\n「Hello」\n\n*An unfinished" },
  });
  await expect(stream.locator('[data-expression="narration"]')).toHaveText(
    "她微笑。",
  );
  await expect(stream).toContainText("*An unfinished");
  const firstBlock = await stream
    .locator('[data-character-block="narration"]')
    .elementHandle();
  await page.request.post(`${api}/__delta`, { data: { text: " action*" } });
  // The final paragraph is still provisional until a boundary or completion.
  await expect(stream).toContainText("*An unfinished action*");
  await expect(stream.locator('[data-expression="narration"]')).toHaveCount(1);
  expect(await firstBlock!.evaluate((el) => el.isConnected)).toBe(true);
  await page.request.post(`${api}/__advance`);
  await expect(stream).toHaveCount(0);
  await expect(
    assistantMessages(page).locator('[data-expression="narration"]'),
  ).toHaveCount(2);
  await page.reload();
  await expect(
    assistantMessages(page).locator('[data-expression="narration"]'),
  ).toHaveCount(2);
  const stored = await (
    await page.request.get(
      `${api}/__seed/api/v1/conversations/${conversation.id}/messages`,
    )
  ).json();
  expect(stored.at(-1).content).toBe(
    "*她微笑。*\n\n「Hello」\n\n*An unfinished action*",
  );
});

test("bare segment labels stream without leaking, render with character styles, and survive reload without rewriting history", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  const conversation = await chat(page);
  const raw =
    "[narration]窗外的天色还亮着。\n[dialogue]谢谢。\n[action]她把背带重新搭上肩。\n[dialogue]我先过去了。";
  // User-authored labels use the ordinary, literal user message path.
  await message(page, conversation.id, raw, "USER");
  await page.goto(`/?conversation=${conversation.id}`);
  await expect(userMessages(page)).toContainText(raw);
  await input(page).fill("Continue");
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
  const stream = page.getByRole("article", {
    name: "Assistant is generating",
    exact: true,
  });
  for (const chunk of [
    "[narr",
    "ation]窗外的天色还亮着。\n[dia",
    "logue]谢谢。\n[act",
    "ion]她把背带重新搭上肩。\n[dialog",
    "ue]我先过去了。",
  ]) {
    await page.request.post(`${api}/__delta`, { data: { text: chunk } });
    await expect(stream).not.toContainText(/\[(?:narr|dia|act)/);
  }
  // Check both body order and actual CSS in the browser, using mocked SSE only.
  const assertPresentation = async (
    scope: ReturnType<typeof assistantMessages>,
  ) => {
    await expect(scope.locator(".character-narration")).toHaveCount(2);
    await expect(scope.locator(".character-bubble")).toHaveCount(2);
    await expect(scope.locator("[data-character-block]")).toHaveText([
      "窗外的天色还亮着。\n",
      "谢谢。\n",
      "她把背带重新搭上肩。\n",
      "我先过去了。",
    ]);
    await expectCharacterPresentation(scope);
    await expect(scope).not.toContainText(/\[(?:narration|dialogue|action)\]/);
  };
  await assertPresentation(stream);
  await page.request.post(`${api}/__advance`);
  await expect(stream).toHaveCount(0);
  await assertPresentation(assistantMessages(page));
  await page.reload();
  await assertPresentation(assistantMessages(page));
  await expect(userMessages(page).first()).toContainText(raw);
  const stored = await (
    await page.request.get(
      `${api}/__seed/api/v1/conversations/${conversation.id}/messages`,
    )
  ).json();
  expect(stored[0].content).toBe(raw);
  expect(stored.at(-1).content).toBe(raw);
});

test("paired and unclosed-final dialogue preserve paragraphs across streaming, completion and reload", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  const conversation = await chat(page);
  const prefix =
    "[[mortis-expression:v1]]\n[narration]Rain falls outside.[/narration]\n[action]She puts down the score.[/action]\n";
  const body = "\nHello.\n\nSecond paragraph. [42] 🌙\n";
  const opening = prefix + "[dialogue]";
  const source = opening + body;
  const closed = source + "[/dialogue]";
  await message(page, conversation.id, closed);
  await page.goto(`/?conversation=${conversation.id}`);
  const reference = await assistantMessages(page)
    .first()
    .locator("[data-character-block]")
    .allTextContents();
  const assertPresentation = async (scope: Locator) => {
    await expect(scope.locator("[data-character-block]")).toHaveText(reference);
    await expect(scope.locator(".character-narration")).toHaveCount(2);
    await expect(scope.locator(".character-bubble")).toHaveCount(1);
    // Exact paragraph text catches edge blank lines without glyph/padding geometry.
    expect(
      await scope.locator(".character-bubble p").allTextContents(),
    ).toEqual(["Hello.", "Second paragraph. [42] 🌙"]);
    await expect(scope).not.toContainText(
      /\[\[mortis-expression:v1\]\]|\[\/?(?:narration|action|dialogue)\]/,
    );
    await expectCharacterPresentation(scope);
  };
  for (const closeFinal of [true, false]) {
    await input(page).fill(
      closeFinal ? "Complete this turn" : "Recover the final segment",
    );
    await input(page).press("Enter");
    await expect(input(page)).toHaveValue("");
    const stream = page.getByRole("article", {
      name: "Assistant is generating",
      exact: true,
    });
    for (const chunk of [
      "[[mortis-exp",
      "ression:v1]]\n[narration]Rain falls outside.[/narration]\n[action]She puts down the score.[/action]\n[dial",
      "ogue]" + body,
    ]) {
      await page.request.post(`${api}/__delta`, { data: { text: chunk } });
      // Delimiters must never flash while split across SSE frames.
      await expect(stream).not.toContainText(
        /\[\[mortis-|\[\/?(?:narr|act|dial)/,
      );
    }
    await assertPresentation(stream);
    if (closeFinal) {
      await page.request.post(`${api}/__delta`, {
        data: { text: "[/dialogue]" },
      });
      await assertPresentation(stream);
    }
    await page.request.post(`${api}/__advance`);
    await expect(stream).toHaveCount(0);
    await assertPresentation(assistantMessages(page).last());
    await page.reload();
    await assertPresentation(assistantMessages(page).last());
    const stored = await (
      await page.request.get(
        `${api}/__seed/api/v1/conversations/${conversation.id}/messages`,
      )
    ).json();
    expect(stored.at(-1).content).toBe(closeFinal ? closed : source);
  }
  await expect(userMessages(page)).toHaveCount(2);
  await expect(assistantMessages(page)).toHaveCount(3);
});

test("an unavailable character list preserves attached history layout", async ({
  page,
}) => {
  const conversation = await chat(page);
  await message(page, conversation.id, "*She waves.*");
  await page.request.post(`${api}/__fault`, {
    data: { method: "GET", path: "/characters", status: 503 },
  });
  await page.goto(`/?conversation=${conversation.id}`);
  await expect(
    assistantMessages(page).locator('[data-character-block="narration"]'),
  ).toHaveText("She waves.");
});
