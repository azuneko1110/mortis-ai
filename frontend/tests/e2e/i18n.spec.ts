import { test, expect, send, conversation, setLanguage } from "./fixtures";
test("Settings changes English to Chinese and preference survives refresh", async ({
  page,
}) => {
  await expect(
    page.getByRole("heading", { name: "Find your companion" }),
  ).toBeVisible();
  await expect(page.getByRole("banner").getByRole("combobox")).toHaveCount(0);
  await setLanguage(page, "zh-CN");
  await expect(
    page.getByRole("heading", { name: "寻找你的伙伴" }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "你的消息", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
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
  await setLanguage(page, "zh-CN");
  await expect(
    page.getByRole("article", { name: "你的消息", exact: true }),
  ).toContainText(content);
  await expect(page.getByRole("article", { name: "助手的消息" })).toContainText(
    "This is a local demo response",
  );
  await page.reload();
  await expect(
    page.getByRole("article", { name: "你的消息", exact: true }),
  ).toContainText(content);
  await setLanguage(page, "en");
  await expect(conversation(page, "New chat")).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(
    page.getByRole("article", { name: "Your message", exact: true }),
  ).toContainText(content);
});
test("cookie-resolved Chinese SSR hydrates without mismatches", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      /hydration|Minified React error #(418|419|421|422|423|425)/i.test(
        message.text(),
      )
    )
      errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await setLanguage(page, "zh-CN");
  const response = await page.reload();
  expect(await response!.text()).toContain('lang="zh-CN"');
  await expect(
    page.getByRole("button", { name: "新建对话", exact: true }),
  ).toBeEnabled();
  expect(errors).toEqual([]);
});
