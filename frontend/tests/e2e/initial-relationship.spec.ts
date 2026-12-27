import { editorSection, expect, setLanguage, test } from "./fixtures";
const api = "http://127.0.0.1:4199";

test("a new character can start at any stage with matching scores", async ({
  page,
}) => {
  await page.goto("/characters/new");
  await page
    .getByRole("textbox", { name: /Character Name/ })
    .fill("Old friend");
  await editorSection(page, "behavior");
  const stage = page.getByRole("combobox", { name: "Relationship stage" });
  const familiarity = page.getByRole("spinbutton", { name: "Familiarity" });
  const trust = page.getByRole("spinbutton", { name: "Trust" });
  await expect(stage).toHaveValue("STRANGER");
  await stage.selectOption("CLOSE");
  await expect(familiarity).toHaveValue("70");
  await expect(trust).toHaveValue("60");
  await page.getByRole("spinbutton", { name: "Affection" }).fill("45");

  // Scores below the stage's minimum are caught before saving, even from another section.
  await familiarity.fill("69");
  await editorSection(page, "basic");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(familiarity).toBeFocused();
  await expect(page.getByRole("alert")).toContainText("minimums");
  await familiarity.fill("");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("whole numbers");
  await familiarity.fill("72");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Old friend", exact: true }),
  ).toBeVisible();

  const [saved] = await (
    await page.request.get(`${api}/__seed/api/v1/characters`)
  ).json();
  await page.goto(`/characters/${saved.id}/state`);
  await expect(page.locator('input[name="stage"]:checked')).toHaveValue(
    "CLOSE",
  );
  await expect(page.locator('input[name="familiarity"]')).toHaveValue("72");
  await expect(page.locator('input[name="trust"]')).toHaveValue("60");
  await expect(page.locator('input[name="affection"]')).toHaveValue("45");

  // Editing goes through the relationship page, so the edit form has no such section.
  await page.goto(`/characters/${saved.id}/edit`);
  await editorSection(page, "behavior");
  await expect(
    page.getByRole("combobox", { name: "Character Initiative" }),
  ).toBeVisible();
  await expect(stage).toHaveCount(0);
});

test("the initial relationship is translated", async ({ page }) => {
  await page.goto("/characters/new");
  await setLanguage(page, "zh-CN");
  await editorSection(page, "behavior");
  await page
    .getByRole("combobox", { name: "关系阶段" })
    .selectOption({ label: "熟悉" });
  await expect(page.getByRole("spinbutton", { name: "熟悉度" })).toHaveValue(
    "35",
  );
  await expect(
    page.getByText("「熟悉」要求熟悉度至少 35、信任度至少 25。"),
  ).toBeVisible();
});
