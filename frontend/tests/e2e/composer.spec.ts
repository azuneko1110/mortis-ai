import { test, expect, input, userMessages, finishReply } from "./fixtures";
const capture = process.env.COMPOSER_REVIEW;
for (const appearance of ["light", "dark"] as const) {
  test(`compact ${appearance} composer resizes, scrolls and scopes focus`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: appearance });
    const composer = page.getByRole("form", {
      name: "Message composer",
      exact: true,
    });
    await input(page).focus();
    if (capture)
      await composer.screenshot({
        path: `/tmp/composer-${capture}-${appearance}.png`,
        animations: "disabled",
      });
    if (capture === "before") return;
    const shell = composer.locator(".chat-composer");
    expect((await shell.boundingBox())!.height).toBeGreaterThanOrEqual(56);
    expect((await shell.boundingBox())!.height).toBeLessThanOrEqual(64);
    const styles = await input(page).evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        border: s.borderTopWidth,
        outline: s.outlineStyle,
        shadow: s.boxShadow,
        background: s.backgroundColor,
        font: s.fontSize,
      };
    });
    expect(styles).toEqual({
      border: "0px",
      outline: "none",
      shadow: "none",
      background: "rgba(0, 0, 0, 0)",
      font: "16px",
    });
    expect(
      await shell.evaluate((el) => getComputedStyle(el).boxShadow),
    ).not.toBe("none");
    const send = page.getByRole("button", {
      name: "Send message",
      exact: true,
    });
    expect((await send.boundingBox())!.width).toBe(38);
    expect(
      await send.evaluate((el) => getComputedStyle(el, "::before").inset),
    ).toBe("-3px");
    await expect(send).toBeDisabled();
    await expect(send).toHaveCSS(
      "background-color",
      appearance === "light" ? "rgb(231, 231, 231)" : "rgb(51, 51, 51)",
    );
    expect(
      await send.evaluate((el) =>
        parseFloat(getComputedStyle(el).borderRadius),
      ),
    ).toBeGreaterThanOrEqual(18);
    await input(page).fill("One\nTwo\nThree");
    await expect(send).toBeEnabled();
    await expect(send).toHaveCSS("background-color", "rgb(153, 133, 207)");
    await send.focus();
    await expect(send).toHaveCSS("outline-style", "solid");
    await expect(send).toHaveCSS("outline-color", "rgb(153, 133, 207)");
    await expect(shell).toHaveCSS("border-color", "rgb(153, 133, 207)");
    await expect(shell).toHaveCSS("border-width", "1px");
    await expect(shell).toHaveCSS(
      "box-shadow",
      "rgba(153, 133, 207, 0.22) 0px 0px 0px 2px",
    );
    expect((await input(page).boundingBox())!.height).toBeGreaterThan(24);
    await input(page).fill(
      Array(30).fill("Long multiline message 中文 日本語").join("\n"),
    );
    expect((await input(page).boundingBox())!.height).toBeLessThanOrEqual(160);
    expect(
      await input(page).evaluate((el) => el.scrollHeight > el.clientHeight),
    ).toBe(true);
    for (const width of [1280, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 600 });
      await expect(send).toBeInViewport();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
    await input(page).fill("");
    expect((await input(page).boundingBox())!.height).toBe(24);
    await input(page).evaluate((el) => el.blur());
    await expect(shell).toHaveCSS(
      "border-color",
      appearance === "light" ? "rgb(231, 231, 235)" : "rgb(64, 64, 71)",
    );
    await expect(shell).toHaveCSS("box-shadow", "none");
    await page.goto("/characters/new");
    const other = page.getByRole("textbox", {
      name: "Description",
      exact: true,
    });
    await other.focus();
    await expect(other).toHaveCSS("outline-style", "none");
    await expect(other).toHaveCSS("border-color", "rgb(153, 133, 207)");
    await expect(other).toHaveCSS(
      "box-shadow",
      "rgba(153, 133, 207, 0.16) 0px 0px 0px 3px",
    );
  });
}
test("IME Enter does not send Chinese/Japanese drafts, while ordinary Enter still sends", async ({
  page,
}) => {
  for (const text of ["中文输入", "日本語入力"]) {
    await input(page).fill(text);
    await input(page).dispatchEvent("keydown", {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      isComposing: true,
    });
    await expect(userMessages(page)).toHaveCount(0);
    await expect(input(page)).toHaveValue(text);
    await input(page).dispatchEvent("keydown", {
      key: "Enter",
      code: "Enter",
      keyCode: 229,
    });
    await expect(userMessages(page)).toHaveCount(0);
  }
  await input(page).press("Enter");
  await expect(userMessages(page)).toContainText("日本語入力");
  await finishReply(page);
  await page.reload();
  await expect(
    page
      .getByRole("form", { name: "Message composer" })
      .locator(".chat-composer"),
  ).toBeVisible();
});
