import { test, expect, setLanguage, expectVisibleFocus } from "./fixtures";
import type { Page } from "@playwright/test";
const api = "http://127.0.0.1:4199/__seed/api/v1";
const prompt =
  "## Final requirements\n\nKeep **all** instructions.\n\n" +
  "Long rule 中文。\n\n".repeat(90) +
  "LAST RULE";
async function seed(page: Page, empty = false) {
  const character = await (
    await page.request.post(`${api}/characters`, {
      data: {
        name: "Detail companion",
        avatar: "moon",
        description: empty
          ? ""
          : "## Introduction\n\nA **kind** companion.\n\n- First\n- Second",
        personality: empty
          ? ""
          : "*Quiet*\n\n<script>window.UNSAFE = true</script>",
        systemPrompt: empty ? "" : prompt,
        exampleDialogues: empty
          ? []
          : [
              {
                user: "First **question**\n\n你好",
                assistant: "*First answer*",
              },
              { user: "Second question", assistant: "Second answer" },
            ],
        initiative: "HIGH",
        expressionStyle: "ROLEPLAY",
        responseLength: "DETAILED",
        internalMonologueEnabled: true,
      },
    })
  ).json();
  await page.goto(`/characters/${character.id}`);
  await expect(
    page.getByRole("heading", { name: character.name, exact: true }),
  ).toBeVisible();
  return character;
}

test("data tabs preserve Markdown and exact source, keyboard navigation and routes", async ({
  page,
}) => {
  const character = await seed(page);
  const tab = page.getByRole("tab", { name: "Profile", exact: true });
  const panel = page.getByRole("tabpanel");
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(
    panel.getByRole("heading", { name: "Introduction", exact: true }),
  ).toBeVisible();
  await expect(panel.locator("strong")).toHaveText("kind");
  await expect(panel.getByRole("listitem")).toHaveText(["First", "Second"]);
  await expect(panel.locator("script,img,iframe")).toHaveCount(0);
  await expect(panel).toContainText("<script>window.UNSAFE = true</script>");
  await tab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(
    page.getByRole("tab", { name: "Example Dialogues", exact: true }),
  ).toBeFocused();
  await expect(panel.locator("h2")).toHaveText(["Example 1", "Example 2"]);
  await expect(panel.locator("h3")).toHaveText([
    "User Message",
    "Character Response",
    "User Message",
    "Character Response",
  ]);
  await expect(panel.locator("strong")).toHaveText("question");
  await page.keyboard.press("End");
  await expect(
    page.getByRole("tab", { name: "Generation Rules", exact: true }),
  ).toBeFocused();
  await expect(panel).toContainText("LAST RULE");
  await expect(panel).toContainText("High — proactive");
  await expect(panel).toContainText("Detailed — additional relevant detail");
  await page
    .getByRole("button", { name: "Show Markdown source", exact: true })
    .click();
  expect(await panel.locator("pre").textContent()).toBe(prompt);
  expect(
    await (await page.request.get(`${api}/characters/${character.id}`)).json(),
  ).toEqual(character);
  await page
    .getByRole("tab", { name: "Generation Rules", exact: true })
    .focus();
  await page.keyboard.press("Home");
  await expect(tab).toBeFocused();
  expect(await panel.locator("pre").first().textContent()).toBe(
    character.description,
  );
  const links = page
    .getByRole("navigation", { name: "Character management", exact: true })
    .getByRole("link");
  for (const [index, path] of ["edit", "memories", "state", "lore"].entries()) {
    await links.nth(index).click();
    await expect(page).toHaveURL(
      new RegExp(`/characters/${character.id}/${path}$`),
    );
    await page.goBack();
  }
});

for (const width of [1440, 320]) {
  test(`actions remain reachable with long content and a short viewport at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 500 });
    await seed(page);
    await page
      .getByRole("tab", { name: "Generation Rules", exact: true })
      .click();
    const start = page.getByRole("button", { name: "Start Chat", exact: true });
    await expect(start).toHaveCount(1);
    await expect(start).toBeInViewport();
    const scroll = page.locator(".character-detail-scroll");
    for (const fraction of [1, 0.5, 1 / 3, 1]) {
      await scroll.evaluate((el, position) => {
        el.scrollTop = el.scrollHeight * position;
      }, fraction);
      await expect(start).toBeInViewport();
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const panel = page.getByRole("tabpanel");
    await expect(panel.locator("p").last()).toBeInViewport();
    if (width === 320) {
      const bottom = (await panel.locator("p").last().boundingBox())!;
      expect(bottom.y + bottom.height).toBeLessThanOrEqual(
        (await start.boundingBox())!.y,
      );
    } else {
      await page
        .locator('summary[aria-label="More character actions"]')
        .click();
      await page
        .getByRole("button", { name: "Delete Character", exact: true })
        .scrollIntoViewIfNeeded();
      await expect(
        page.getByRole("button", { name: "Delete Character", exact: true }),
      ).toBeInViewport();
    }

    await start.click();
    await expect(
      page.getByRole("region", { name: "Chat character", exact: true }),
    ).toHaveText("Detail companion");
  });
}

test("empty fields and Chinese dark mobile layout retain management and confirmation", async ({
  page,
}) => {
  await seed(page, true);
  await setLanguage(page, "zh-CN");
  await page.setViewportSize({ width: 390, height: 700 });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.getByRole("tabpanel")).toContainText("未设置");
  await page.getByRole("tab", { name: "示例对话", exact: true }).click();
  await expect(page.getByRole("tabpanel")).toHaveText("尚未添加示例对话。");
  await expect(
    page.getByRole("button", { name: "开始对话", exact: true }),
  ).toBeInViewport();
  await page.locator('summary[aria-label="更多角色操作"]').click();
  await page.getByRole("button", { name: "删除角色", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "删除角色？", exact: true });
  await expect(
    dialog.getByRole("button", { name: "取消", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "删除角色", exact: true }),
  ).toBeFocused();
});

test("mobile action reserves room for a failed start without hiding the final content", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await seed(page);
  await page
    .getByRole("tab", { name: "Generation Rules", exact: true })
    .click();
  await page.route("**/resources/mutations", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ ok: false, error: { kind: "unavailable" } }),
    }),
  );
  await page.getByRole("button", { name: "Start Chat", exact: true }).click();
  await expect(
    page.locator(".character-detail-start").getByRole("alert"),
  ).toBeVisible();
  // Wait for the ResizeObserver layout pass after the error expands the footer.
  await expect
    .poll(async () => {
      await page.locator(".character-detail-scroll").evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      const end = (await page
        .getByRole("tabpanel")
        .locator("p")
        .last()
        .boundingBox())!;
      const action = (await page
        .locator(".character-detail-start")
        .boundingBox())!;
      return end.y + end.height - action.y;
    })
    .toBeLessThanOrEqual(0);
  await expect(
    page.getByRole("button", { name: "Start Chat", exact: true }),
  ).toBeEnabled();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`profile actions and More disclosure stay usable across viewports in ${colorScheme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await seed(page);
    const profile = page.locator(".character-profile");
    const title = page.getByRole("heading", {
      name: "Detail companion",
      exact: true,
    });
    const more = page.locator('summary[aria-label="More character actions"]');
    const links = page.locator(".character-profile-management a");
    for (const [width, height] of [
      [320, 700],
      [390, 844],
      [844, 390],
    ]) {
      await page.setViewportSize({ width, height });
      await profile.scrollIntoViewIfNeeded();
      await expect(title).toBeVisible();
      const m = (await more.boundingBox())!;
      expect(m.width).toBeGreaterThanOrEqual(44);
      expect(m.height).toBeGreaterThanOrEqual(44);
      const boxes = await links.evaluateAll((nodes) =>
        nodes.map((node) => {
          const b = node.getBoundingClientRect();
          return {
            height: b.height,
            fits: node.scrollWidth <= node.clientWidth,
          };
        }),
      );
      for (const box of boxes) {
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.fits).toBe(true);
      }
      await more.focus();
      await page.keyboard.press("Space");
      const menu = page.locator(".character-profile-more-content");
      await expect(menu).toBeVisible();
      const bounds = (await menu.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      await page.keyboard.press("Tab");
      await expect(
        menu.getByRole("button", {
          name: "Completely reset character",
          exact: true,
        }),
      ).toBeFocused();
      await page.keyboard.press("Tab");
      const remove = page.getByRole("button", {
        name: "Delete Character",
        exact: true,
      });
      await expect(remove).toBeFocused();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", {
        name: "Delete character?",
        exact: true,
      });
      await expect(
        dialog.getByRole("button", { name: "Cancel", exact: true }),
      ).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(remove).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(more).toBeFocused();
      await expectVisibleFocus(more);
      await expect(menu).not.toBeVisible();
      await expect(
        page.getByRole("button", { name: "Start Chat", exact: true }),
      ).toHaveCount(1);
      await expect(
        page.getByRole("button", { name: "Start Chat", exact: true }),
      ).toBeInViewport();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const link of await links.all()) {
      await link.scrollIntoViewIfNeeded();
      await expect(link).toBeInViewport();
    }
    await expect(
      page.getByRole("button", { name: "Start Chat", exact: true }),
    ).toBeInViewport();
  });
}

for (const width of [1440, 320]) {
  test(`management actions remain reachable with visible keyboard focus at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 });
    await seed(page);
    const links = page
      .getByRole("navigation", { name: "Character management", exact: true })
      .getByRole("link");
    await expect(links).toHaveCount(4);
    const more = page.getByLabel("More character actions", { exact: true });
    for (const action of [...(await links.all()), more]) {
      await action.scrollIntoViewIfNeeded();
      await expect(action).toBeInViewport();
      await page.keyboard.press("Tab");
      await action.focus();
      await expectVisibleFocus(action);
    }
  });
}
