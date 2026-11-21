import {
  test,
  expect,
  input,
  assistantMessages,
  userMessages,
} from "./fixtures";
import type { Page } from "@playwright/test";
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
for (const theme of ["light", "dark"] as const) {
  test(`character narration is subtle, escaped and persistent in ${theme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    const conversation = await chat(page);
    const raw =
      "*奏稍稍皱了皱眉。*\n\n「哈？」\n\n*She smiles. 彼女は笑う。🌙*";
    await message(page, conversation.id, raw);
    await message(
      page,
      conversation.id,
      "Normal *inline emphasis* and **bold**.\n\n```\n\n*code*\n\n```\n\n*<img src=x onerror=alert(1)>*",
    );
    await message(
      page,
      conversation.id,
      "[[mortis-expression:v1]]\n[narration]The room is quiet.[/narration][dialogue]Hello.[/dialogue]",
    );
    await message(page, conversation.id, "*User text stays literal*", "USER");
    await page.goto(`/?conversation=${conversation.id}`);
    const first = assistantMessages(page).first();
    const narration = first.locator('[data-expression="narration"]');
    await expect(narration).toHaveCount(2);
    await expect(narration.first()).toHaveText("奏稍稍皱了皱眉。");
    await expect(first).toContainText("「哈？」");
    const style = await narration.first().evaluate((node) => {
      const computed = getComputedStyle(node);
      return {
        size: parseFloat(computed.fontSize),
        color: computed.color,
        whiteSpace: computed.whiteSpace,
      };
    });
    expect(style.size).toBe(16);
    expect(style.color).toBe(
      theme === "light" ? "rgb(111, 106, 125)" : "rgb(184, 177, 200)",
    );
    await expect(narration.first()).toHaveCSS("font-style", "italic");
    await expect(first.locator(".character-bubble")).toHaveCSS(
      "background-color",
      "rgb(127, 104, 187)",
    );
    expect(style.whiteSpace).toBe("pre-wrap");
    await expect(assistantMessages(page).nth(1)).toContainText(
      "Normal *inline emphasis* and **bold**.",
    );
    await expect(assistantMessages(page).nth(1)).toContainText("*code*");
    await expect(
      assistantMessages(page).nth(1).locator("img,script,a"),
    ).toHaveCount(0);
    await expect(
      assistantMessages(page).nth(1).locator('[data-expression="narration"]'),
    ).toHaveText("<img src=x onerror=alert(1)>");
    await expect(
      assistantMessages(page).nth(2).locator('[data-expression="narration"]'),
    ).toHaveCSS(
      "color",
      theme === "light" ? "rgb(111, 106, 125)" : "rgb(184, 177, 200)",
    );
    await expect(userMessages(page)).toContainText("*User text stays literal*");
    await expect(
      userMessages(page).locator('[data-expression="narration"]'),
    ).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.reload();
    await expect(narration).toHaveCount(2);
    const stored = await (
      await page.request.get(
        `${api}/__seed/api/v1/conversations/${conversation.id}/messages`,
      )
    ).json();
    expect(stored[0].content).toBe(raw);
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
  await expect(stream).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(stream.locator(".character-bubble")).toHaveCSS(
    "padding",
    "12px 16px",
  );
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
    for (const narrative of await scope.locator(".character-narration").all()) {
      await expect(narrative).toHaveCSS("font-style", "italic");
      await expect(narrative).toHaveCSS("color", "rgb(111, 106, 125)");
      await expect(narrative).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    }
    for (const dialogue of await scope.locator(".character-bubble").all()) {
      await expect(dialogue).toHaveCSS(
        "background-color",
        "rgb(127, 104, 187)",
      );
    }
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
