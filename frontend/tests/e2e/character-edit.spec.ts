import { editorSection } from "./fixtures";
import { test, expect, setLanguage } from "./fixtures";
import { readFileSync } from "node:fs";
const api = "http://127.0.0.1:4199/__seed/api/v1";
const png = readFileSync("../backend/src/test/resources/portraits/static.png");
for (const appearance of ["light", "dark"] as const) {
  test(`compact ${appearance} character settings preserve legacy fallback and portraits`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: appearance });
    const character = await (
      await page.request.post(`${api}/characters`, {
        data: {
          name: "Sora",
          avatar: "moon",
          personality: "Original personality",
          systemPrompt: "Original prompt",
        },
      })
    ).json();
    await page.request.post(
      `${api}/characters/${character.id}/portraits/DEFAULT`,
      {
        multipart: {
          file: { name: "portrait.png", mimeType: "image/png", buffer: png },
        },
      },
    );
    const before = await (
      await page.request.get(`${api}/characters/${character.id}/portraits`)
    ).json();
    await page.goto(`/characters/${character.id}/edit`);
    await expect(
      page.getByRole("combobox", { name: "Choose Avatar", exact: true }),
    ).toHaveCount(0);
    const style = page.getByRole("combobox", {
        name: "Expression Style",
        exact: true,
      }),
      length = page.getByRole("combobox", {
        name: "Response Length",
        exact: true,
      });
    await editorSection(page, "behavior");
    await style.scrollIntoViewIfNeeded();
    await page.setViewportSize({ width: 1280, height: 900 });
    const a = await style.boundingBox(),
      b = await length.boundingBox();
    expect(a!.y).toBe(b!.y);
    expect(b!.x).toBeGreaterThan(a!.x);
    for (const select of [
      style,
      length,
      page.getByRole("combobox", { name: "Character Initiative", exact: true }),
    ]) {
      await expect(select).toHaveCSS("appearance", "none");
      await expect(select).toHaveCSS("padding-right", "44px");
      expect((await select.boundingBox())!.height).toBe(48);
      const arrow = select.locator("..").locator("svg");
      await expect(arrow).toHaveAttribute("aria-hidden", "true");
      expect(
        await arrow.evaluate((el) => getComputedStyle(el).pointerEvents),
      ).toBe("none");
      const s = await select.boundingBox(),
        icon = await arrow.boundingBox();
      expect(s!.x + s!.width - icon!.x - icon!.width).toBe(16);
      expect(
        Math.abs(s!.y + s!.height / 2 - (icon!.y + icon!.height / 2)),
      ).toBeLessThan(1);
    }
    await style.selectOption("ROLEPLAY");
    await length.selectOption("SHORT");
    await page
      .getByRole("checkbox", {
        name: "Fictional Internal Monologue",
        exact: true,
      })
      .check();
    if (process.env.EDIT_REVIEW)
      await page.screenshot({
        path: `/tmp/character-edit-${appearance}-desktop.png`,
        animations: "disabled",
      });
    await page.setViewportSize({ width: 390, height: 844 });
    expect((await length.boundingBox())!.y).toBeGreaterThan(
      (await style.boundingBox())!.y,
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    if (process.env.EDIT_REVIEW)
      await page.screenshot({
        path: `/tmp/character-edit-${appearance}-mobile.png`,
        animations: "disabled",
      });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/characters/${character.id}$`));
    const saved = await (
      await page.request.get(`${api}/characters/${character.id}`)
    ).json();
    expect(saved).toMatchObject({
      avatar: "moon",
      personality: "Original personality",
      systemPrompt: "Original prompt",
      expressionStyle: "ROLEPLAY",
      responseLength: "SHORT",
      internalMonologueEnabled: true,
    });
    expect(
      (
        await (
          await page.request.get(`${api}/characters/${character.id}/portraits`)
        ).json()
      ).portraits,
    ).toEqual(before.portraits);
    await page
      .getByRole("link", { name: "Edit Character", exact: true })
      .click();
    await editorSection(page, "behavior");
    await expect(
      page.getByRole("checkbox", {
        name: "Fictional Internal Monologue",
        exact: true,
      }),
    ).toBeChecked();
    await setLanguage(page, "zh-CN");
    await editorSection(page, "behavior");
    await expect(
      page.getByRole("combobox", { name: "表达风格", exact: true }),
    ).toHaveValue("ROLEPLAY");
    await expect(
      page.getByRole("checkbox", { name: "虚构内心独白", exact: true }),
    ).toHaveAccessibleDescription(/不会显示模型的私密推理/);
  });
}
