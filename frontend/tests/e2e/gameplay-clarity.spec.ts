import { test, expect, setLanguage } from "./fixtures";
const api = "http://127.0.0.1:4199";
for (const width of [1440, 320])
  for (const language of ["en", "zh-CN"] as const)
    test(`relationship stage explanations at ${width}px in ${language}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 740 });
      await setLanguage(page, language);
      const zh = language === "zh-CN";
      const character = await (
        await page.request.post(`${api}/__seed/api/v1/characters`, {
          data: {
            name: "Clarity companion",
            personality: "Calm",
            avatar: "moon",
          },
        })
      ).json();
      await page.goto(`/characters/${character.id}/state`);
      const select = page.getByLabel(zh ? "关系阶段" : "Relationship stage", {
        exact: true,
      });
      await expect(select).toBeEnabled();
      for (const [label, values] of [
        [zh ? "初识" : "Acquaintance", ["10", "5"]],
        [zh ? "熟悉" : "Familiar", ["35", "25"]],
        [zh ? "亲近" : "Close", ["70", "60"]],
      ] as const) {
        const row = page.getByRole("row").filter({
          has: page.getByRole("rowheader", { name: label, exact: true }),
        });
        await expect(row.getByRole("cell")).toHaveText([...values]);
      }

      await expect(
        page.getByText(
          zh
            ? "手动选择关系阶段属于高级管理覆盖操作"
            : "Manual stage selection is an advanced management override.",
          { exact: false },
        ),
      ).toBeVisible();
      await expect(
        page.getByText(
          zh
            ? "自动成长不会降低阶段"
            : "Automatic changes never lower the stage.",
          { exact: false },
        ),
      ).toBeVisible();
      await expect(
        page.getByText(
          zh
            ? "启用后，符合条件且成功完成的对话可增加熟悉度和信任度"
            : "When enabled, eligible completed conversations may increase Familiarity and Trust.",
          { exact: false },
        ),
      ).toBeVisible();
      await expect(select).toHaveAttribute(
        "aria-describedby",
        /manual-stage-help/,
      );
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    });
