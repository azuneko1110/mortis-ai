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
      const parent = getComputedStyle(node.parentElement!);
      return {
        size: parseFloat(computed.fontSize),
        normal: parseFloat(parent.fontSize),
        color: computed.color,
        normalColor: parent.color,
        whiteSpace: computed.whiteSpace,
      };
    });
    expect(style.size).toBeLessThan(style.normal);
    expect(style.color).not.toBe(style.normalColor);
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
    ).toHaveClass(/text-muted/);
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
  const conversation = await chat(page);
  await page.goto(`/?conversation=${conversation.id}`);
  await input(page).fill("Continue");
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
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
  await page.request.post(`${api}/__delta`, { data: { text: " action*" } });
  await expect(stream.locator('[data-expression="narration"]')).toHaveCount(2);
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
