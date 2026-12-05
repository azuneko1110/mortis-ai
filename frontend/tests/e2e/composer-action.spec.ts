import {
  chatTest as test,
  expect,
  input,
  userMessages,
  finishReply,
  setLanguage,
} from "./fixtures";

import type { Page } from "@playwright/test";

const api = "http://127.0.0.1:4199";
// Resize and scroll checks need a browser; submission/stream contracts are also
// exercised by chat.spec.ts and the SSE unit tests.
async function exerciseResize(page: Page) {
  const field = input(page);
  const send = page.getByRole("button", { name: "Send message", exact: true });
  const singleLineHeight = (await field.boundingBox())!.height;
  await field.fill("One\nTwo\nThree");
  await expect
    .poll(async () => (await field.boundingBox())!.height)
    .toBeGreaterThan(singleLineHeight);
  const longDraft = Array(30)
    .fill("Long multiline message 中文 日本語")
    .join("\n");
  await field.fill(longDraft);
  await expect
    .poll(() => field.evaluate((el) => el.scrollHeight > el.clientHeight))
    .toBe(true);
  await field.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  expect(await field.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(field).toHaveValue(longDraft);
  for (const width of [1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 600 });
    await expect(field).toBeInViewport();
    await expect(send).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await field.fill("");
  await expect
    .poll(async () => (await field.boundingBox())!.height)
    .toBe(singleLineHeight);
  // A placeholder too long for a narrow field is truncated, not wrapped.
  await page.setViewportSize({ width: 240, height: 600 });
  await expect
    .poll(async () => (await field.boundingBox())!.height)
    .toBe(singleLineHeight);
  await expect(send).toBeDisabled();
}

for (const [width, theme] of [
  [1280, "light"],
  [320, "dark"],
] as const) {
  test(`${theme} composer resizes and keeps Send/Stop usable at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme: theme });
    await exerciseResize(page);
    await page.setViewportSize({ width, height: 844 });
    const composer = page.getByRole("form", {
      name: "Message composer",
      exact: true,
    });
    // The unified Send/Stop control; the image picker is a separate button.
    const button = composer.locator("button.chat-send");
    await expect(button).toHaveCount(1);
    await expect(button).toHaveAccessibleName("Send message");
    await expect(button).toBeDisabled();
    await input(page).fill("Hello");
    await expect(button).toBeEnabled();
    await button.click();
    await expect(input(page)).toHaveValue("");
    await expect(button).toHaveAccessibleName("Stop generating");
    await expect(button).toHaveAttribute("type", "button");
    await expect(button).toBeInViewport();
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
      await expect(button).toBeFocused();
      expect(
        await button.evaluate((el) => {
          const style = getComputedStyle(el);
          return (
            (style.outlineStyle !== "none" &&
              parseFloat(style.outlineWidth) > 0) ||
            style.boxShadow !== "none"
          );
        }),
      ).toBe(true);
      await button.press("Enter");
      await expect(button).toBeDisabled();
      await expect(button).toHaveAttribute("aria-busy", "true");
      await expect(button).toHaveAccessibleName("Stop generating");
      await expect.poll(() => stops).toBe(1);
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
    await expect(composer.locator("button.chat-send")).toHaveCount(1);
    await expect(composer.getByRole("button")).toHaveCount(2);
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
    .locator("button.chat-send");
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
