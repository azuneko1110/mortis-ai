import { test, expect, setLanguage } from "./fixtures";
const api = "http://127.0.0.1:4199";
for (const width of [1440, 320])
  for (const language of ["en", "zh-CN"] as const)
    test(`gameplay management locked and empty explanations at ${width}px in ${language}`, async ({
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
            ? "熟悉度和信任度达到门槛不会自动提升阶段"
            : "Scores alone never promote a stage.",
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
      const chat = await (
        await page.request.post(`${api}/__seed/api/v1/conversations`, {
          data: { title: "Clarity chat", characterId: character.id },
        })
      ).json();
      await page.goto(`/?conversation=${chat.id}`);
      const entry = page.getByRole("button", {
        name: zh ? "角色事件" : "Character Events",
        exact: true,
      });
      const panel = page.getByRole("dialog", {
        name: zh ? "角色事件" : "Character events",
        exact: true,
      });
      await entry.click();
      await expect(
        panel.getByRole("status").filter({
          hasText: zh
            ? "当前角色尚未配置剧情事件。"
            : "No character events are currently assigned to this character.",
        }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await page.request.post(`${api}/__events`, {
        data: {
          characterId: character.id,
          events: [
            {
              eventId: "locked",
              title: "Registered locked story",
              status: "LOCKED",
              introduction: "Hidden story must stay private",
              choices: [],
            },
          ],
        },
      });
      await entry.click();
      await expect(panel).toContainText(
        zh ? "仅聊天并不保证解锁" : "chatting alone does not guarantee access",
      );
      await expect(panel).not.toContainText("Hidden story must stay private");
      await expect(panel).not.toContainText(
        zh
          ? "当前角色尚未配置剧情事件"
          : "No character events are currently assigned",
      );
      await expect(
        panel.getByRole("button", {
          name: zh ? "开始事件" : "Start event",
          exact: true,
        }),
      ).toHaveCount(0);
      expect(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(
        true,
      );
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.keyboard.press("Escape");
      await expect(entry).toBeFocused();
      await expect(
        page.getByRole("textbox", {
          name: zh ? "你的消息" : "Your message",
          exact: true,
        }),
      ).toBeEditable();
      await page.request.post(`${api}/__events`, {
        data: {
          characterId: character.id,
          events: [
            {
              eventId: "locked",
              title: "Registered locked story",
              status: "AVAILABLE",
              introduction: "Authored story",
              choices: [],
            },
          ],
        },
      });
      await page.reload();
      const hint = page.getByRole("region", {
        name: zh ? "新的角色事件已解锁" : "New character event unlocked",
        exact: true,
      });
      await expect(hint).toContainText(
        zh ? "不会取消事件" : "does not cancel the event",
      );
      await expect(hint).toContainText(
        zh ? "角色事件" : "the Character Events button",
      );
      await expect(
        hint.getByRole("button", {
          name: zh ? "稍后再说" : "Maybe later",
          exact: true,
        }),
      ).toHaveAccessibleDescription(
        zh ? /不会取消事件/ : /does not cancel the event/,
      );
      await hint
        .getByRole("button", {
          name: zh ? "稍后再说" : "Maybe later",
          exact: true,
        })
        .click();
      await expect(hint).toHaveCount(0);
      await entry.click();
      await expect(
        panel.getByRole("button", {
          name: zh ? "开始事件" : "Start event",
          exact: true,
        }),
      ).toBeEnabled();
    });
