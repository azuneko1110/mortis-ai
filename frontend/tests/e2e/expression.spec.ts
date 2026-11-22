import {
  test,
  expect,
  setLanguage,
  editorSection,
  assistantMessages,
} from "./fixtures";
const api = "http://127.0.0.1:4199";
test("expression settings persist with keyboard controls, Chinese labels, pending state and recoverable errors", async ({
  page,
}) => {
  await page.goto("/characters/new");
  await editorSection(page, "behavior");
  const style = page.getByRole("combobox", { name: "Expression Style" });
  const length = page.getByRole("combobox", { name: "Response Length" });
  const monologue = page.getByRole("checkbox", {
    name: "Fictional Internal Monologue",
  });
  await expect(style).toHaveValue("DIALOGUE");
  await expect(length).toHaveValue("MEDIUM");
  await expect(monologue).not.toBeChecked();
  await expect(monologue).toHaveAccessibleDescription(/never exposes/);
  await style.focus();
  await page.keyboard.press("Tab");
  await expect(length).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(monologue).toBeFocused();
  await page.keyboard.press("Space");
  await expect(monologue).toBeChecked();
  await style.selectOption("LIGHT_NOVEL");
  await length.selectOption("DETAILED");
  await editorSection(page, "basic");
  await page
    .getByRole("textbox", { name: /Character Name/ })
    .fill("Expression test");
  await editorSection(page, "behavior");
  await page.request.post(`${api}/__fault`, {
    data: { method: "POST", path: "/characters", status: 503 },
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("backend is unavailable");
  await expect(style).toHaveValue("LIGHT_NOVEL");
  await expect(monologue).toBeChecked();
  await page.request.post(`${api}/__fault`, {
    data: { method: "POST", path: "/characters", delay: 1200 },
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(style).toBeDisabled();
  await expect(length).toBeDisabled();
  await expect(monologue).toBeDisabled();
  await expect(
    page.getByRole("heading", { name: "Expression test", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Edit Character", exact: true }).click();
  await editorSection(page, "behavior");
  await expect(style).toHaveValue("LIGHT_NOVEL");
  await page.reload();
  await editorSection(page, "behavior");
  await expect(length).toHaveValue("DETAILED");
  await expect(monologue).toBeChecked();
  await setLanguage(page, "zh-CN");
  await editorSection(page, "behavior");
  await expect(page.getByRole("region", { name: "角色表达" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "表达风格" })).toHaveValue(
    "LIGHT_NOVEL",
  );
  await expect(page.getByRole("combobox", { name: "回复长度" })).toHaveValue(
    "DETAILED",
  );
  await page.getByRole("checkbox", { name: "虚构内心独白" }).uncheck();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Expression test", exact: true }),
  ).toBeVisible();
  const saved = (
    await (await page.request.get(`${api}/__seed/api/v1/characters`)).json()
  )[0];
  expect(saved).toMatchObject({
    expressionStyle: "LIGHT_NOVEL",
    responseLength: "DETAILED",
    internalMonologueEnabled: false,
  });
});

test("structured history renders escaped segments, preserves legacy text, supports selection and mobile layout", async ({
  page,
}) => {
  const conversation = await (
    await page.request.post(`${api}/__seed/api/v1/conversations`, {
      data: { title: "Expression display" },
    })
  ).json();
  const malicious =
    '<script>window.EXPRESSION_ATTACK=1</script><img src=x onerror="window.EXPRESSION_ATTACK=1">javascript:alert(1)';
  const raw =
    "[[mortis-expression:v1]]\n[dialogue]Hello 你好。[/dialogue][action]A small wave.[/action][thought]虚构想法。[/thought][narration]The room is quiet.[/narration][dialogue]" +
    malicious +
    "[/dialogue]";
  const literal = "[thought]Historical literal dialogue[/thought] [draft] [42]";
  for (const content of [raw, literal])
    await page.request.post(
      `${api}/__seed/api/v1/conversations/${conversation.id}/messages`,
      { data: { role: "ASSISTANT", content } },
    );
  await page.goto(`/?conversation=${conversation.id}`);
  const messages = assistantMessages(page);
  await expect(messages).toHaveCount(2);
  for (const type of ["dialogue", "action", "thought", "narration"])
    await expect(
      messages.first().locator(`[data-expression="${type}"]`).first(),
    ).toBeVisible();
  await expect(messages.first().locator("script,img,a")).toHaveCount(0);
  await expect(messages.first()).toContainText(malicious);
  expect(await page.evaluate(() => "EXPRESSION_ATTACK" in window)).toBe(false);
  await expect(messages.last()).toContainText(literal);
  await expect(messages.first()).not.toContainText(
    /\[\[mortis-expression:v1\]\]|\[\/?(?:action|thought|narration|dialogue)\]/,
  );
  await expect(
    messages.last().locator('[data-expression="thought"]'),
  ).toHaveCount(0);
  const selection = await messages.first().evaluate((node) => {
    window.getSelection()!.selectAllChildren(node);
    return window.getSelection()!.toString();
  });
  expect(selection).toContain("Hello 你好");
  expect(selection).toContain("A small wave");
  expect(selection).not.toContain("[action]");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.reload();
  await expect(
    messages.first().locator('[data-expression="thought"]'),
  ).toContainText("虚构想法");
  await expect(messages.last()).toContainText(literal);
});
