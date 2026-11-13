import { test, expect, send, conversation } from "./fixtures";

test("English labels switch to Chinese and the preference survives refresh", async ({
  page,
}) => {
  await expect(
    page.getByRole("heading", { name: "Welcome to Mortis AI" }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Your message", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Interface language" })
    .selectOption("zh-CN");
  await expect(
    page.getByRole("heading", { name: "欢迎来到 Mortis AI" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "新建对话", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "你的消息", exact: true }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await page.reload();
  await expect(page.getByRole("combobox", { name: "界面语言" })).toHaveValue(
    "zh-CN",
  );
  await expect(page.getByRole("button", { name: "发送消息" })).toBeDisabled();
});

test("language changes preserve message content and snapshot conversation titles", async ({
  page,
}) => {
  const content = "My original message / 保持原文";
  await send(page, content);
  await expect(conversation(page, "New chat")).toHaveAttribute(
    "aria-current",
    "true",
  );
  await page
    .getByRole("combobox", { name: "Interface language" })
    .selectOption("zh-CN");
  await expect(
    page.getByRole("article", { name: "你的消息", exact: true }),
  ).toContainText(content);
  await expect(page.getByRole("article", { name: "助手的消息" })).toContainText(
    "This is a local demo response",
  );
  await expect(
    page
      .getByRole("navigation", { name: "主导航" })
      .getByRole("list")
      .getByRole("button", { name: "New chat", exact: true }),
  ).toHaveAttribute("aria-current", "true");
  await page.reload();
  await expect(
    page.getByRole("article", { name: "你的消息", exact: true }),
  ).toContainText(content);
  await page.getByRole("combobox", { name: "界面语言" }).selectOption("en");
  await expect(conversation(page, "New chat")).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(
    page.getByRole("article", { name: "Your message", exact: true }),
  ).toContainText(content);
});

test("switching and hydrating a saved Chinese locale produce no hydration failures", async ({
  page,
}) => {
  const hydrationErrors: string[] = [];
  // Production React reports hydration failures as minified invariant codes.
  const hydration =
    /hydration|hydrat(?:e|ing)|server rendered|server-rendered|did not match|Minified React error #(418|419|421|422|423|425)\b/i;
  page.on("console", (message) => {
    if (message.type() === "error" && hydration.test(message.text()))
      hydrationErrors.push(message.text());
  });
  page.on("pageerror", (error) => hydrationErrors.push(error.message));
  await page
    .getByRole("combobox", { name: "Interface language" })
    .selectOption("zh-CN");
  await expect(
    page.getByRole("heading", { name: "欢迎来到 Mortis AI" }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByRole("combobox", { name: "界面语言" })).toHaveValue(
    "zh-CN",
  );
  await expect(
    page.getByRole("button", { name: "新建对话", exact: true }),
  ).toBeEnabled();
  expect(hydrationErrors).toEqual([]);
});
