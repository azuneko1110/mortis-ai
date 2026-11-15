import {
  test,
  expect,
  navigation,
  userMessages,
  assistantMessages,
} from "./fixtures";
import { legacyData } from "../support/legacy-data.ts";
import type { Page } from "@playwright/test";
const api = "http://127.0.0.1:4199";
async function seed(page: Page) {
  const data = legacyData();
  await page.evaluate((value) => {
    localStorage.setItem(
      "mortis-ai:characters:v1",
      JSON.stringify(value.characters),
    );
    localStorage.setItem(
      "mortis-ai:conversations:v1",
      JSON.stringify(value.history),
    );
  }, data);
  return data;
}
async function preview(page: Page) {
  await page.goto("/import");
  await page
    .getByRole("button", { name: "Preview browser data", exact: true })
    .click();
}
async function confirm(page: Page) {
  await page.getByRole("checkbox").check();
  await page
    .getByRole("button", { name: "Import confirmed data", exact: true })
    .click();
}
async function counts(page: Page) {
  return (await page.request.get(`${api}/api/v1/characters`)).json();
}

test("preview requires confirmation, preserves original storage, imports relationships and refreshes sidebar", async ({
  page,
}) => {
  const source = await seed(page);
  await expect(
    navigation(page).getByRole("link", {
      name: "Import browser data",
      exact: true,
    }),
  ).toHaveCount(0);
  await page.goto("/import");
  expect(await counts(page)).toHaveLength(0);
  await page
    .getByRole("button", { name: "Preview browser data", exact: true })
    .click();
  await expect(page.getByRole("definition")).toHaveText(["1", "2", "2"]);
  await expect(
    page.getByRole("button", { name: "Import confirmed data", exact: true }),
  ).toBeDisabled();
  expect(await counts(page)).toHaveLength(0);
  await confirm(page);
  await expect(
    page.getByRole("heading", { name: "Import complete", exact: true }),
  ).toBeFocused();
  expect(await counts(page)).toHaveLength(1);
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem("mortis-ai:characters:v1")!),
    ),
  ).toEqual(source.characters);
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem("mortis-ai:conversations:v1")!),
    ),
  ).toEqual(source.history);
  await page
    .getByRole("link", { name: "Open imported conversation", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Chat character", exact: true }),
  ).toContainText("Legacy Luna");
  await expect(userMessages(page)).toContainText("Legacy user / 你好");
  await expect(assistantMessages(page)).toContainText("Legacy assistant");
  await page.reload();
  await expect(assistantMessages(page)).toHaveCount(1);
});

test("refresh and repeated preview return a saved receipt instead of duplicate records", async ({
  page,
}) => {
  await seed(page);
  await preview(page);
  await confirm(page);
  await expect(
    page.getByRole("heading", { name: "Import complete", exact: true }),
  ).toBeVisible();
  await page.reload();
  await page
    .getByRole("button", { name: "Preview browser data", exact: true })
    .click();
  await confirm(page);
  await expect(
    page.getByRole("heading", {
      name: "This snapshot was already imported",
      exact: true,
    }),
  ).toBeVisible();
  expect(await counts(page)).toHaveLength(1);
});

test("lost success response can be retried safely with the same preview", async ({
  page,
}) => {
  await seed(page);
  await preview(page);
  await page.request.post(`${api}/__fault`, {
    data: {
      method: "POST",
      path: "/imports/legacy",
      afterCommit: true,
      status: 503,
    },
  });
  await confirm(page);
  await expect(page.getByRole("alert")).toContainText("backend is unavailable");
  expect(await counts(page)).toHaveLength(1);
  await page
    .getByRole("button", { name: "Import confirmed data", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "This snapshot was already imported",
      exact: true,
    }),
  ).toBeVisible();
  expect(await counts(page)).toHaveLength(1);
});

test("editing an imported snapshot is rejected without copying previously imported records", async ({
  page,
}) => {
  await seed(page);
  await preview(page);
  await confirm(page);
  await expect(
    page.getByRole("heading", { name: "Import complete", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem("mortis-ai:characters:v1")!);
    data.characters[0].name = "Later edit";
    localStorage.setItem("mortis-ai:characters:v1", JSON.stringify(data));
  });
  await preview(page);
  await confirm(page);
  await expect(page.getByRole("alert")).toContainText(
    "already imported from another snapshot",
  );
  expect(await counts(page)).toHaveLength(1);
});

test("corrupt data is rejected, empty data is explicit, and opening the page never imports automatically", async ({
  page,
}) => {
  await page.goto("/import");
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Preview browser data", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("No legacy");
  await page.evaluate(() =>
    localStorage.setItem("mortis-ai:characters:v1", "{broken"),
  );
  await page
    .getByRole("button", { name: "Preview browser data", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "character data is invalid",
  );
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  expect(await counts(page)).toHaveLength(0);
  expect(
    await page.evaluate(() => localStorage.getItem("mortis-ai:characters:v1")),
  ).toBe("{broken");
});

test("Chinese preview and confirmation work on mobile with retained language preference", async ({
  page,
}) => {
  await seed(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("combobox", { name: "Interface language" })
    .selectOption("zh-CN");
  await page.goto("/import");
  await expect(
    page.getByRole("heading", { name: "导入旧版浏览器数据", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "预览浏览器数据", exact: true })
    .click();
  await page.getByRole("checkbox").check();
  await page
    .getByRole("button", { name: "导入已确认的数据", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "导入完成", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect(
    await page.evaluate(() => localStorage.getItem("mortis-ai.ui-language")),
  ).toBe("zh-CN");
});

test("backend validation identifies rejected fields and leaves the preview available for retry", async ({
  page,
}) => {
  await seed(page);
  await preview(page);
  await page.request.post(`${api}/__fault`, {
    data: { method: "POST", path: "/imports/legacy", status: 400 },
  });
  await confirm(page);
  await expect(
    page.getByText("Rejected entries or fields (nothing imported):", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole("main").getByRole("list")).toContainText("name");
  expect(await counts(page)).toHaveLength(0);
  await page
    .getByRole("button", { name: "Import confirmed data", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Import complete", exact: true }),
  ).toBeVisible();
});
