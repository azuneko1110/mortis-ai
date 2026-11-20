import { test, expect, setLanguage } from "./fixtures";
const api = "http://127.0.0.1:4199";
async function open(page: import("@playwright/test").Page) {
  const c = await (
    await page.request.post(`${api}/__seed/api/v1/characters`, {
      data: { name: "Lore companion" },
    })
  ).json();
  await page.goto(`/characters/${c.id}`);
  await page
    .getByRole("link", { name: "Character Lorebook", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Character Lorebook", exact: true }),
  ).toBeVisible();
  return c;
}
test("Lorebook CRUD, preview, toggles, translated controls and keyboard deletion persist", async ({
  page,
}) => {
  const c = await open(page);
  await expect(page.getByText("No lore entries yet.")).toBeVisible();
  await expect(page.getByLabel("Entry name", { exact: true })).toHaveCount(0);
  await page
    .getByRole("button", { name: "Add lore entry", exact: true })
    .click();
  const editor = page.getByRole("region", {
    name: "Add lore entry",
    exact: true,
  });
  await editor.getByLabel("Entry name", { exact: true }).fill("CRYCHIC");
  await editor.getByLabel("Lore content").fill("A fictional band / 虚构乐队");
  await editor
    .getByRole("textbox", { name: "Keywords", exact: true })
    .fill("CRYCHIC\n春日影");
  await editor.getByText("Advanced settings", { exact: true }).click();
  await editor
    .getByRole("combobox", { name: "Category", exact: true })
    .selectOption("ORGANIZATION");
  await editor
    .getByRole("combobox", { name: "Canon type", exact: true })
    .selectOption("ALTERNATE_UNIVERSE");
  await editor.getByLabel("Priority", { exact: true }).fill("80");
  await editor.getByRole("button", { name: "Save lore entry" }).click();
  const saved = page.getByRole("region", {
    name: "Saved lore entries",
    exact: true,
  });
  await expect(
    saved.getByRole("heading", { name: "CRYCHIC", exact: true }),
  ).toBeVisible();
  const preview = page.getByRole("region", {
    name: "Activation preview",
    exact: true,
  });
  await preview.getByLabel("Sample message").fill("你还记得春日影吗？");
  await preview.getByRole("button", { name: "Test activation" }).click();
  await expect(preview.getByRole("status")).toContainText("Included");
  await saved.getByRole("button", { name: "Disable entry" }).click();
  await expect(
    saved.getByRole("button", { name: "Enable entry" }),
  ).toBeVisible();
  await preview.getByRole("button", { name: "Test activation" }).click();
  await expect(preview.getByRole("status")).toContainText(
    "No entries selected.",
  );
  await saved.getByRole("button", { name: "Enable entry" }).click();
  await expect(
    saved.getByRole("button", { name: "Disable entry" }),
  ).toBeVisible();
  await saved.getByRole("button", { name: "Edit lore entry" }).click();
  const edit = page.getByRole("region", {
    name: "Edit lore entry",
    exact: true,
  });
  await edit.getByLabel("Entry name", { exact: true }).fill("Band updated");
  await edit
    .getByRole("combobox", { name: "Activation mode", exact: true })
    .selectOption("ALWAYS");
  await edit.getByRole("textbox", { name: "Keywords", exact: true }).fill("");
  await edit.getByRole("button", { name: "Save lore entry" }).click();
  await expect(
    saved.getByRole("heading", { name: "Band updated" }),
  ).toBeVisible();
  await page.reload();
  await expect(saved).toContainText("Always eligible");
  expect(
    (
      await (
        await page.request.get(`${api}/__seed/api/v1/characters/${c.id}/lore`)
      ).json()
    )[0],
  ).toMatchObject({
    name: "Band updated",
    keywords: [],
    activationMode: "ALWAYS",
    enabled: true,
    priority: 80,
  });
  const trigger = saved.getByRole("button", { name: "Delete lore entry" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Delete this lore entry?" });
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await setLanguage(page, "zh-CN");
  await expect(
    page.getByRole("heading", { name: "角色设定集", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "编辑设定条目" }).click();
  await page.getByText("高级设置", { exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "设定类型", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("region", { name: "已保存的设定条目", exact: true })
    .getByRole("button", { name: "删除设定条目" })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "确认删除", exact: true })
    .click();
  await expect(page.getByText("尚无设定条目。")).toBeVisible();
});

test("Lorebook validation, inert content, loading/errors and stale saves preserve drafts", async ({
  page,
}) => {
  const c = await open(page);
  await expect(page.getByLabel("Entry name", { exact: true })).toHaveCount(0);
  await page
    .getByRole("button", { name: "Add lore entry", exact: true })
    .click();
  const editor = page.getByRole("region", {
    name: "Add lore entry",
    exact: true,
  });
  await editor.getByLabel("Entry name", { exact: true }).fill("Safe entry");
  const attack =
    '<img src=x onerror="window.LORE_ATTACK=1">javascript:alert(1)';
  await editor.getByLabel("Lore content").fill(attack);
  await editor.getByRole("button", { name: "Save lore entry" }).click();
  await expect(editor.getByLabel("Keywords", { exact: true })).toBeFocused();
  expect(
    await editor
      .getByLabel("Keywords", { exact: true })
      .evaluate((el: HTMLTextAreaElement) => el.validity.valueMissing),
  ).toBe(true);
  await editor
    .getByRole("textbox", { name: "Keywords", exact: true })
    .fill("band");
  await page.request.post(`${api}/__fault`, {
    data: { method: "POST", path: "/lore", status: 503 },
  });
  await editor.getByRole("button", { name: "Save lore entry" }).click();
  await expect(page.getByRole("alert")).toContainText("backend is unavailable");
  await expect(editor.getByLabel("Lore content")).toHaveValue(attack);
  await page.request.post(`${api}/__fault`, {
    data: { method: "POST", path: "/lore", delay: 1200 },
  });
  await editor.getByRole("button", { name: "Save lore entry" }).click();
  await expect(editor.getByLabel("Entry name", { exact: true })).toBeDisabled();
  const saved = page.getByRole("region", {
    name: "Saved lore entries",
    exact: true,
  });
  await expect(
    saved.getByRole("heading", { name: "Safe entry" }),
  ).toBeVisible();
  await expect(saved.locator("img,script,a")).toHaveCount(0);
  await expect(saved).toContainText(attack);
  expect(await page.evaluate(() => "LORE_ATTACK" in window)).toBe(false);
  await saved.getByRole("button", { name: "Edit lore entry" }).click();
  const edit = page.getByRole("region", {
    name: "Edit lore entry",
    exact: true,
  });
  await edit.getByLabel("Lore content").fill("Unsent draft");
  const entry = (
    await (
      await page.request.get(`${api}/__seed/api/v1/characters/${c.id}/lore`)
    ).json()
  )[0];
  await page.request.put(
    `${api}/__seed/api/v1/characters/${c.id}/lore/${entry.id}`,
    {
      data: { ...entry, content: "Changed by another editor" },
    },
  );
  await edit.getByRole("button", { name: "Save lore entry" }).click();
  await expect(page.getByRole("alert")).toContainText("Reload before");
  await expect(edit.getByLabel("Lore content")).toHaveValue("Unsent draft");
  await page.request.post(`${api}/__fault`, {
    data: { method: "GET", path: "/lore", status: 503 },
  });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("backend is unavailable");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    saved.getByRole("heading", { name: "Safe entry" }),
  ).toBeVisible();
});

for (const width of [360, 1280]) {
  test(`Lore workspace retains drafts, validates priority and restores focus at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 820 });
    const c = await open(page);
    const writes: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "POST") writes.push(req.url());
    });
    const add = page.getByRole("button", { name: "Add lore entry" });
    await add.click();
    const name = page.getByLabel("Entry name", { exact: true });
    await expect(name).toBeFocused();
    await expect(name).toHaveCSS("border-radius", "12px");
    await expect(name).toHaveCSS("outline-style", "none");
    await expect(name).toHaveCSS("border-color", "rgb(153, 133, 207)");
    await expect(name).toHaveCSS("box-shadow", /153, 133, 207.*3px/);
    await expect(add).toHaveCSS("border-radius", "6px");
    await name.fill("Station");
    await page.getByLabel("Lore content").fill("A quiet station outside town.");
    const keywords = page.getByRole("textbox", {
      name: "Keywords",
      exact: true,
    });
    await keywords.fill("Tokyo\n東京");
    const mode = page.getByLabel("Activation mode");
    await mode.selectOption("ALWAYS");
    await expect(keywords).not.toHaveAttribute("required", "");
    await mode.selectOption("KEYWORD");
    await expect(keywords).toHaveValue("Tokyo\n東京");
    await mode.selectOption("ALWAYS");
    const disclosure = page
      .locator("summary")
      .filter({ hasText: "Advanced settings" });
    await disclosure.focus();
    await page.keyboard.press("Enter");
    const toggle = page.getByRole("switch", { name: "Enabled" });
    await toggle.focus();
    await page.keyboard.press("Space");
    await expect(toggle).not.toBeChecked();
    const priority = page.getByLabel("Priority", { exact: true });
    await priority.fill("101");
    await disclosure.click();
    await expect(disclosure).toContainText("Disabled");
    const save = page.getByRole("button", { name: "Save lore entry" });
    await save.click();
    await expect(priority).toBeFocused();
    await priority.fill("0");
    const cancel = page.getByRole("button", { name: "Cancel", exact: true });
    page.once("dialog", (d) => d.dismiss());
    await cancel.click();
    await expect(name).toHaveValue("Station");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(writes).toHaveLength(0);
    await save.click();
    await expect(
      page.getByRole("heading", { name: "Saved lore entries" }),
    ).toBeFocused();
    await expect(name).toHaveCount(0);
    const row = (
      await (
        await page.request.get(`${api}/__seed/api/v1/characters/${c.id}/lore`)
      ).json()
    )[0];
    expect(row).toMatchObject({
      activationMode: "ALWAYS",
      keywords: ["Tokyo", "東京"],
      priority: 0,
      enabled: false,
    });
    const edit = page.getByRole("button", { name: "Edit lore entry" });
    await edit.click();
    await name.fill("Unsaved change");
    page.once("dialog", (d) => d.accept());
    await cancel.click();
    await expect(edit).toBeFocused();
    await expect(
      page.getByRole("heading", { name: "Station", exact: true }),
    ).toBeVisible();
  });
}
