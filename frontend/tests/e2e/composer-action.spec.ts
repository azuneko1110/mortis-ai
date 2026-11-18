import {
  test,
  expect,
  input,
  userMessages,
  finishReply,
  setLanguage,
} from "./fixtures";

const api = "http://127.0.0.1:4199";
for (const [width, theme] of [
  [1280, "light"],
  [320, "dark"],
] as const) {
  test(`one stable Send/Stop control at ${width}px handles pending cancellation`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme: theme });
    const composer = page.getByRole("form", {
      name: "Message composer",
      exact: true,
    });
    const button = composer.getByRole("button");
    await expect(button).toHaveCount(1);
    await expect(button).toHaveCSS("border-radius", "9999px");
    await expect(button).toHaveAccessibleName("Send message");
    await expect(button).toBeDisabled();
    await expect(button.locator("svg")).toHaveAttribute("fill", "none");
    await input(page).fill("Hello");
    await expect(button).toBeEnabled();
    const before = await button.boundingBox();
    const element = await button.elementHandle();
    await button.click();
    await expect(input(page)).toHaveValue("");
    await expect(button).toHaveAccessibleName("Stop generating");
    await expect(button).toHaveAttribute("type", "button");
    await expect(button.locator("svg")).toHaveAttribute("fill", "currentColor");
    await expect(button).toHaveCSS("background-color", "rgb(153, 133, 207)");
    expect(await button.boundingBox()).toEqual(before);
    expect(await element!.evaluate((el) => el.isConnected)).toBe(true);
    await composer.screenshot({
      path: test.info().outputPath("composer-generating.png"),
    });
    await input(page).fill("Next draft");
    await input(page).press("Enter");
    await expect(userMessages(page)).toHaveCount(1);
    await expect(input(page)).toHaveValue("Next draft");

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let stops = 0;
    await page.route("**/resources/generate", async (route) => {
      if (route.request().method() === "DELETE") {
        stops++;
        await gate;
      }
      await route.continue();
    });
    try {
      await button.focus();
      await button.press("Enter");
      await expect(button).toBeDisabled();
      await expect(button).toHaveAttribute("aria-busy", "true");
      await expect(button).toHaveAccessibleName("Stop generating");
      await expect.poll(() => stops).toBe(1);
      expect(await button.boundingBox()).toEqual(before);
      // A second synthetic click and textarea Enter must not cancel/send again.
      await button.evaluate((el: HTMLButtonElement) => el.click());
      await input(page).press("Enter");
      await expect(userMessages(page)).toHaveCount(1);
      expect(stops).toBe(1);
    } finally {
      release();
    }
    await expect(button).toHaveAccessibleName("Send message");
    await expect(button).toBeEnabled();
    await expect(button).not.toHaveAttribute("aria-busy", "true");
    await expect(input(page)).toHaveValue("Next draft");
    const counts = await (
      await page.request.get(`${api}/__generation-stats`)
    ).json();
    expect(counts.starts).toBe(1);
    expect(counts.stops).toBe(1);
    await button.click();
    await expect(button).toHaveAccessibleName("Stop generating");
    await finishReply(page);
    await expect(button).toHaveAccessibleName("Send message");
    await expect(button).toBeDisabled();
    await expect(composer.getByRole("button")).toHaveCount(1);
    expect(await button.boundingBox()).toEqual(before);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
}

test("unified control uses Chinese labels and restores Send after Stop failure", async ({
  page,
}) => {
  await setLanguage(page, "zh-CN");
  const textbox = page.getByRole("textbox", { name: "你的消息", exact: true });
  const button = page
    .getByRole("form", { name: "消息输入区", exact: true })
    .getByRole("button");
  await textbox.fill("你好");
  await expect(button).toHaveAccessibleName("发送消息");
  await button.click();
  await expect(button).toHaveAccessibleName("停止生成");
  await page.request.post(`${api}/__fault`, {
    data: { method: "DELETE", status: 503, code: "unavailable" },
  });
  await button.click();
  await expect(
    page.getByText("已停止本地接收，但远程取消未获确认。"),
  ).toBeVisible();
  await expect(button).toHaveAccessibleName("发送消息");
  await expect(button).toBeDisabled();
  expect(
    (await (await page.request.get(`${api}/__generation-stats`)).json()).starts,
  ).toBe(1);
});
