import { editorSection } from "./fixtures";
import { test, expect, setLanguage } from "./fixtures";
const api = "http://127.0.0.1:4199";
test("initiative has accessible keyboard controls, translations and persisted settings", async ({
  page,
}) => {
  await page.goto("/characters/new");
  await editorSection(page, "behavior");
  const selector = page.getByRole("combobox", { name: "Character Initiative" });
  await expect(selector).toHaveValue("MEDIUM");
  await expect(selector).toHaveAccessibleDescription(
    /Personality and your boundaries/,
  );
  await expect(selector.getByRole("option")).toHaveCount(3);
  await selector.focus();
  await expect(selector).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("combobox", { name: "Expression Style" }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(selector).toBeFocused();
  // Native popup key handling varies by OS; selection uses Playwright's native select API.
  await selector.selectOption("HIGH");
  await expect(selector).toHaveValue("HIGH");
  await editorSection(page, "basic");
  await page
    .getByRole("textbox", { name: /Character Name/ })
    .fill("Initiative test");
  await editorSection(page, "behavior");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Initiative test", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Edit Character", exact: true }).click();
  await editorSection(page, "behavior");
  await expect(selector).toHaveValue("HIGH");
  await page.reload();
  await editorSection(page, "behavior");
  await expect(selector).toHaveValue("HIGH");
  await setLanguage(page, "zh-CN");
  await editorSection(page, "behavior");
  const chinese = page.getByRole("combobox", { name: "角色主动性" });
  await expect(chinese).toHaveValue("HIGH");
  await expect(chinese.getByRole("option", { name: /低/ })).toBeAttached();
  await expect(chinese.getByRole("option", { name: /中/ })).toBeAttached();
  await expect(chinese.getByRole("option", { name: /高/ })).toBeAttached();
  await expect(chinese).toHaveAccessibleDescription(/角色个性和你的边界/);
  await chinese.selectOption("LOW");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Initiative test", exact: true }),
  ).toBeVisible();
  const saved = await (
    await page.request.get(`${api}/__seed/api/v1/characters`)
  ).json();
  expect(saved[0].initiative).toBe("LOW");
});

test("failed saves retain selection and pending saves disable initiative", async ({
  page,
}) => {
  await page.goto("/characters/new");
  await editorSection(page, "behavior");
  await editorSection(page, "basic");
  await page
    .getByRole("textbox", { name: /Character Name/ })
    .fill("Error test");
  await editorSection(page, "behavior");
  const selector = page.getByRole("combobox", { name: "Character Initiative" });
  await selector.selectOption("HIGH");
  await page.request.post(`${api}/__fault`, {
    data: { method: "POST", path: "/characters", status: 503 },
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("backend is unavailable");
  await expect(selector).toHaveValue("HIGH");
  await expect(selector).toBeEnabled();
  await page.request.post(`${api}/__fault`, {
    data: { method: "POST", path: "/characters", delay: 1200 },
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(selector).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Saving…", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("heading", { name: "Error test", exact: true }),
  ).toBeVisible();
});
