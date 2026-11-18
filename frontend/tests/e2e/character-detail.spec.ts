import { test, expect, setLanguage } from "./fixtures";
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
    const before = (await start.boundingBox())!;
    const scroll = page.locator(".character-detail-scroll");
    await scroll.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(start).toBeInViewport();
    if (width === 320) {
      expect((await start.boundingBox())!.y).toBeCloseTo(before.y, 0);
    } else {
      // The panel first scrolls past Back, then sticks below the shell header.
      await scroll.evaluate((el) => {
        el.scrollTop = el.scrollHeight / 2;
      });
      const stuckY = (await start.boundingBox())!.y;
      expect(stuckY).toBeLessThanOrEqual(before.y);
      await scroll.evaluate((el) => {
        el.scrollTop = el.scrollHeight / 3;
      });
      expect((await start.boundingBox())!.y).toBeCloseTo(stuckY, 0);
      await scroll.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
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
      await expect(page.locator(".character-profile")).toHaveCSS(
        "position",
        "sticky",
      );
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
    await page.screenshot({
      path: test.info().outputPath(`detail-${width}.png`),
    });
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
  test(`compact mobile profile and More disclosure in ${colorScheme} mode preserve desktop layout`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await seed(page);
    const profile = page.locator(".character-profile");
    const avatar = page.locator(".character-profile-identity > span");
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
      await expect(avatar).toHaveCSS("width", "56px");
      await expect(avatar).toHaveCSS("height", "56px");
      await expect(avatar).toHaveCSS("border-radius", "12px");
      await expect(links.first()).toHaveCSS("border-radius", "6px");
      await expect(title).toHaveCSS("font-size", "20px");
      const p = (await profile.boundingBox())!;
      expect(p.height).toBeLessThan(280);
      const m = (await more.boundingBox())!;
      expect(m.width).toBe(44);
      expect(m.height).toBe(44);
      expect(m.y).toBeLessThan((await links.first().boundingBox())!.y);
      await expect(more.locator("span")).not.toBeVisible();
      const boxes = await links.evaluateAll((nodes) =>
        nodes.map((node) => {
          const b = node.getBoundingClientRect();
          return {
            x: b.x,
            y: b.y,
            height: b.height,
            fits: node.scrollWidth <= node.clientWidth,
          };
        }),
      );
      expect(boxes[0].y).toBe(boxes[1].y);
      expect(boxes[2].y).toBe(boxes[3].y);
      expect(boxes[0].x).toBe(boxes[2].x);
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
      expect((await profile.boundingBox())!.height).toBe(p.height);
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
      await expect(more).toHaveCSS("outline-color", "rgb(153, 133, 207)");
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
      await page.screenshot({
        path: test.info().outputPath(`compact-${colorScheme}-${width}.png`),
      });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(avatar).toHaveCSS("width", "80px");
    await expect(title).toHaveCSS("font-size", "24px");
    await expect(more.locator("span")).toBeVisible();
    await expect(profile).toHaveCSS("position", "sticky");
    await expect(profile).toHaveCSS("padding", "20px");
    const desktopRows = await links.evaluateAll((nodes) =>
      nodes.map((el) => el.getBoundingClientRect().x),
    );
    expect(new Set(desktopRows).size).toBe(1);
    await expect(links.first()).toHaveCSS("border-width", "0px");
    await expect(page.locator(".character-detail-start")).toHaveCSS(
      "position",
      "static",
    );
  });
}

for (const width of [1440, 320]) {
  test(`management action colors, focus and active treatment at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 });
    await seed(page);
    const actions = page.locator(".character-management-action");
    await expect(actions).toHaveCount(5);
    for (const action of await actions.all()) {
      await action.scrollIntoViewIfNeeded();
      await page.mouse.move(0, 0);
      await expect(action).toHaveCSS("color", "rgb(85, 81, 95)");
      await expect(action).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(action.locator("svg")).toHaveCSS(
        "color",
        "rgb(119, 115, 129)",
      );
      await action.hover();
      await expect(action).toHaveCSS("color", "rgb(64, 57, 77)");
      await expect(action.locator("svg")).toHaveCSS(
        "color",
        "rgb(127, 104, 187)",
      );
      await expect(action).toHaveCSS("background-color", "rgb(248, 246, 252)");
      await page.mouse.down();
      await expect(action).toHaveCSS("background-color", "rgb(231, 231, 231)");
      await page.mouse.move(0, 0);
      await page.mouse.up();
      await page.keyboard.press("Tab");
      await action.focus();
      await expect(action).toHaveCSS("outline-color", "rgb(153, 133, 207)");
      await expect(action).toHaveCSS("outline-style", "solid");
      await expect(action).toHaveCSS("border-radius", "6px");
    }
  });
}
