import { editorSection } from "./fixtures";
import { test, expect, setLanguage } from "./fixtures";

for (const mobile of [false, true]) {
  test(`example dialogue CRUD preserves order and clears all examples (${mobile ? "mobile Chinese" : "desktop English"})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/characters/new");
    if (mobile) await setLanguage(page, "zh-CN");
    const add = page.getByRole("button", {
      name: mobile ? "添加示例" : "Add example",
      exact: true,
    });
    const save = page.getByRole("button", {
      name: mobile ? "保存" : "Save",
      exact: true,
    });
    await page
      .getByRole("textbox", { name: mobile ? /角色名称/ : /Character Name/ })
      .fill("Example companion");
    await editorSection(page, "examples");
    await add.click();
    await save.click();
    await expect(page.getByRole("alert")).toContainText(
      mobile ? "非空" : "nonblank",
    );
    const users = page.locator(
      'textarea[name^="exampleDialogues."][name$=".user"]',
    );
    const replies = page.locator(
      'textarea[name^="exampleDialogues."][name$=".assistant"]',
    );
    await expect(users.first()).toBeFocused();
    await expect(users.first()).toHaveAttribute("maxlength", "1000");
    await users.first().fill("First question / 你好");
    await replies.first().fill("First reply");
    await add.click();
    await users.nth(1).fill("Second question");
    await replies.nth(1).fill("Second reply");
    await save.click();
    await expect(
      page.getByRole("heading", { name: "Example companion", exact: true }),
    ).toBeVisible();
    const path = new URL(page.url()).pathname;
    await page.goto(`${path}/edit`);
    await editorSection(page, "examples");
    await expect(users).toHaveCount(2);
    await expect(users.first()).toHaveValue("First question / 你好");
    await expect(replies.nth(1)).toHaveValue("Second reply");
    await page.locator('button[id$="-toggle"]').nth(1).click();
    await replies.nth(1).fill("Edited reply");
    await page.locator('button[id$="-toggle"]').first().click();
    await page
      .getByRole("button", {
        name: mobile ? "移除示例 1" : "Remove example 1",
        exact: true,
      })
      .click();
    await expect(users.first()).toHaveValue("Second question");
    await save.click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await page.goto(`${path}/edit`);
    await editorSection(page, "examples");
    await expect(replies.first()).toHaveValue("Edited reply");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page
      .getByRole("button", {
        name: mobile ? "移除示例 1" : "Remove example 1",
        exact: true,
      })
      .click();
    await save.click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await page.goto(`${path}/edit`);
    await editorSection(page, "examples");
    await expect(users).toHaveCount(0);
  });
}

test("example count is bounded and switching cards does not reuse examples", async ({
  page,
}) => {
  await page.goto("/characters/new");
  await page
    .getByRole("textbox", { name: /Character Name/ })
    .fill("Bounded examples");
  await editorSection(page, "examples");
  const add = page.getByRole("button", { name: "Add example", exact: true });
  for (let i = 0; i < 10; i++) {
    await add.click();
    await page
      .getByRole("textbox", { name: "User Message", exact: true })
      .first()
      .fill(`Question ${i}`);
    await page
      .getByRole("textbox", { name: "Character Response", exact: true })
      .first()
      .fill(`Reply ${i}`);
  }
  await expect(add).toBeDisabled();
  await expect(
    page.getByText("10 / 10 examples", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Bounded examples", exact: true }),
  ).toBeVisible();
  await page.goto("/characters/new");
  await expect(
    page.getByRole("textbox", { name: "User Message", exact: true }),
  ).toHaveCount(0);
  await editorSection(page, "examples");
  await expect(
    page.getByText("0 / 10 examples", { exact: true }),
  ).toBeVisible();
});
