import {
  test,
  expect,
  navigation,
  actions,
  setLanguage,
  send,
} from "./fixtures";
import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
const api = "http://127.0.0.1:4199/__seed/api/v1";
async function seed(page: Page, title: string, count = 1) {
  const c = await (
    await page.request.post(`${api}/conversations`, { data: { title } })
  ).json();
  const rows = [];
  for (let i = 0; i < count; i++)
    rows.push(
      await (
        await page.request.post(`${api}/conversations/${c.id}/messages`, {
          data: {
            role: i % 2 ? "ASSISTANT" : "USER",
            content:
              i === 0
                ? "needle 中文 日本語 50% a_b\n<action>波</action>"
                : `line ${i}`,
          },
        })
      ).json(),
    );
  return { c, rows };
}
async function openSearch(page: Page) {
  await navigation(page)
    .getByRole("button", { name: "Search chats", exact: true })
    .click();
  return page.getByRole("dialog", { name: "Search chats", exact: true });
}
test("search jumps to an unloaded historical message, survives refresh and preserves paging", async ({
  page,
}) => {
  const { c, rows } = await seed(page, "Long conversation", 240);
  await page.goto(`/?conversation=${c.id}`);
  await expect(
    page.getByRole("log").getByText("needle 中文", { exact: false }),
  ).toHaveCount(0);
  const dialog = await openSearch(page);
  await dialog.getByLabel("Search scope").selectOption("CURRENT_CONVERSATION");
  await dialog.getByLabel("Search messages").fill("日本語");
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await dialog
    .getByRole("link")
    .filter({ hasText: "Long conversation" })
    .click();
  await expect(page).toHaveURL(new RegExp(`message=${rows[0].id}`));
  const target = page.locator(`[data-message-id="${rows[0].id}"]`);
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  await expect(page.getByRole("log").locator("[data-message-id]")).toHaveCount(
    50,
  );
  await page.reload();
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  await page.getByRole("link", { name: "Newer messages", exact: true }).click();
  await expect(page.getByRole("log").locator("[data-message-id]")).toHaveCount(
    100,
  );
  await page
    .getByRole("link", { name: "Latest messages", exact: true })
    .click();
  await expect(
    page.getByRole("log").getByText("line 239", { exact: true }),
  ).toBeVisible();
});
test("sending a reply before browsing keeps page boundaries anchored to stored history", async ({
  page,
}) => {
  const { c, rows } = await seed(page, "Long conversation", 210);
  await page.goto(`/?conversation=${c.id}`);
  await send(page, "New reply before paging");
  const older = page.getByRole("link", { name: "Older messages", exact: true });
  await expect(older).toHaveAttribute(
    "href",
    `/?conversation=${c.id}&before=${rows[112].id}`,
  );
  await older.click();
  const log = page.getByRole("log");
  await expect(log.locator("[data-message-id]")).toHaveCount(100);
  await expect(log.getByText("New reply before paging")).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Newer messages", exact: true }),
  ).toHaveAttribute("href", `/?conversation=${c.id}&after=${rows[111].id}`);
  await page.getByRole("link", { name: "Newer messages", exact: true }).click();
  await expect(log.getByText("line 200", { exact: true })).toBeVisible();
});

test("all-conversation search supports literal matching, pagination, empty and error states", async ({
  page,
}) => {
  const { c } = await seed(page, "First");
  await seed(page, "Second");
  for (let i = 0; i < 23; i++)
    await page.request.post(`${api}/conversations/${c.id}/messages`, {
      data: { role: "USER", content: "needle extra" },
    });
  await page.goto(`/?conversation=${c.id}`);
  const dialog = await openSearch(page);
  await dialog.getByLabel("Search messages").fill("needle");
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await expect(dialog.getByRole("link")).toHaveCount(20);
  await dialog.getByRole("button", { name: "Load more results" }).click();
  await expect(dialog.getByRole("link")).toHaveCount(25);
  for (const q of ["中文", "日本語", "%", "_", "<action>"]) {
    await dialog.getByLabel("Search messages").fill(q);
    await dialog.getByRole("button", { name: "Search", exact: true }).click();
    await expect(dialog.getByRole("link")).toHaveCount(2);
    await expect(dialog.getByRole("link").first().locator("mark")).toHaveText(
      q,
    );
  }
  await dialog.getByLabel("Search messages").fill("absent");
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("No matching messages.");
  await page.request.post("http://127.0.0.1:4199/__fault", {
    data: { method: "GET", path: "/messages/search", status: 503 },
  });
  await dialog.getByLabel("Search messages").fill("needle");
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("unavailable");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
});
test("search ignores cancelled responses and deleted targets fail gracefully", async ({
  page,
}) => {
  const { c, rows } = await seed(page, "Delete target");
  await page.goto(`/?conversation=${c.id}`);
  const dialog = await openSearch(page);
  await page.request.post("http://127.0.0.1:4199/__fault", {
    data: { method: "GET", path: "/messages/search", delay: 700 },
  });
  await dialog.getByLabel("Search messages").fill("needle");
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("Searching…");
  await dialog.getByLabel("Search messages").fill("absent");
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("No matching messages.");
  await page.request.delete(`${api}/conversations/${c.id}`);
  await page.goto(`/?conversation=${c.id}&message=${rows[0].id}`);
  await expect(page.getByRole("alert")).toContainText("no longer exists");
});
test("conversation menus download complete Markdown and JSON, show errors and support Chinese on mobile", async ({
  page,
}) => {
  const { c } = await seed(page, "Export title", 130);
  await page.goto(`/?conversation=${c.id}`);
  for (const format of ["Markdown", "JSON"]) {
    await actions(page, c.title).click();
    const download = page.waitForEvent("download");
    await navigation(page)
      .getByRole("button", { name: `Export ${format}`, exact: true })
      .click();
    const file = await download;
    const text = await readFile((await file.path())!, "utf8");
    expect(file.suggestedFilename()).toContain(`mortis-conversation-${c.id}.`);
    if (format === "JSON") {
      const value = JSON.parse(text);
      expect(value.version).toBe(1);
      expect(value.messages).toHaveLength(130);
      expect(value.messages[0].content).toContain("<action>波</action>");
    } else expect(text).toContain("needle 中文 日本語");
    await expect(page).toHaveURL(new RegExp(`conversation=${c.id}$`));
    await actions(page, c.title).click();
  }
  await page.request.post("http://127.0.0.1:4199/__fault", {
    data: { method: "GET", path: "/export", status: 503 },
  });
  await actions(page, c.title).click();
  await navigation(page)
    .getByRole("button", { name: "Export JSON", exact: true })
    .click();
  await expect(navigation(page).getByRole("alert")).toContainText(
    "Export failed",
  );
  await setLanguage(page, "zh-CN");
  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.getByRole("button", {
    name: "打开导航",
    exact: true,
  });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("button", { name: "搜索聊天", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "搜索聊天" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

for (const appearance of ["light", "dark"] as const) {
  test(`search dialog keyboard controls and responsive ${appearance} layout`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: appearance });
    await seed(page, "Keyboard search");
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      if (width === 390)
        await page.getByRole("button", { name: "Open navigation" }).click();
      const trigger = navigation(page).getByRole("button", {
        name: "Search chats",
        exact: true,
      });
      const dialog = await openSearch(page);
      const query = dialog.getByRole("textbox", { name: "Search messages" });
      const close = dialog.getByRole("button", { name: "Close", exact: true });
      const cancel = dialog.getByRole("button", {
        name: "Cancel",
        exact: true,
      });
      await expect(query).toBeFocused();
      // A modal dialog makes the sidebar inert, even to explicit focus attempts.
      await trigger.evaluate((element) => element.focus());
      await expect(query).toBeFocused();
      await expect(
        dialog.getByRole("button", { name: "Search", exact: true }),
      ).toBeDisabled();

      await page.keyboard.press("Shift+Tab");
      await expect(close).toBeFocused();

      await page.keyboard.press("Tab");
      await expect(query).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(
        dialog.getByRole("combobox", { name: "Search scope" }),
      ).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(cancel).toBeFocused();
      await cancel.click();
      await expect(dialog).not.toBeVisible();
      await expect(trigger).toBeFocused();
      await trigger.press("Enter");
      await close.click();
      await expect(dialog).not.toBeVisible();
      await expect(trigger).toBeFocused();
      await trigger.press("Enter");
      await page.keyboard.press("Escape");
      await expect(dialog).not.toBeVisible();
      await expect(trigger).toBeFocused();
      await trigger.press("Enter");
      let requests = 0;
      const countSearch = (request: import("@playwright/test").Request) => {
        if (new URL(request.url()).pathname === "/resources/chat-search")
          requests++;
      };
      page.on("request", countSearch);
      await query.fill("needle");
      await query.press("Enter");
      await expect(dialog.getByRole("link")).toHaveCount(1);
      expect(requests).toBe(1);
      page.off("request", countSearch);
      expect(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      const bounds = await dialog.boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
      await page.setViewportSize({ width, height: 360 });
      await cancel.click();
      await expect(dialog).not.toBeVisible();
    }
  });
}

test("current-conversation results are cleared after switching chats", async ({
  page,
}) => {
  const { c } = await seed(page, "Origin chat");
  const { c: next } = await seed(page, "Destination chat", 0);
  await page.goto("/?conversation=" + c.id);
  const dialog = await openSearch(page);
  await dialog.getByLabel("Search scope").selectOption("CURRENT_CONVERSATION");
  await dialog.getByLabel("Search messages").fill("needle");
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await expect(dialog.getByRole("link")).toContainText("Origin chat");
  await page.keyboard.press("Escape");
  await navigation(page)
    .getByRole("button", { name: "Destination chat", exact: true })
    .click();
  await expect(page).toHaveURL("/?conversation=" + next.id);
  await openSearch(page);
  await expect(dialog.getByRole("link")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await expect(dialog).toContainText("No matching messages.");
});
