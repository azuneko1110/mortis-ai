import { test, expect } from "./fixtures";
const api = "http://127.0.0.1:4199/__seed/api/v1";
const section = (page: import("@playwright/test").Page, name: string) =>
  page.locator(`[role="tab"][id$="-tab-${name}"]`).click();

test("workspace retains drafts across sections, protects Cancel, and saves exact prompt and examples", async ({
  page,
}) => {
  await page.goto("/characters/new");
  await page
    .getByRole("textbox", { name: /Character Name/ })
    .fill("Editor companion");
  await section(page, "system");
  const prompt = page.getByRole("textbox", {
    name: "System Prompt",
    exact: true,
  });
  const original = "  Instructions\n\n    indented\n最后一行";
  await prompt.fill(original);
  await page
    .getByRole("button", { name: "Expand editor", exact: true })
    .click();
  await expect(prompt).toBeFocused();
  await expect(prompt).toHaveValue(original);
  await prompt.press("Escape");
  await expect(
    page.getByRole("button", { name: "Expand editor", exact: true }),
  ).toBeVisible();
  await section(page, "examples");
  const add = page.getByRole("button", { name: "Add example", exact: true });
  await add.click();
  await expect(
    page.locator('button[aria-controls$="-panel"]').first(),
  ).toHaveCSS("border-radius", "8px");
  await page
    .getByRole("textbox", { name: "User Message", exact: true })
    .fill("Question one");
  await page
    .getByRole("textbox", { name: "Character Response", exact: true })
    .fill("Answer one");
  await add.click();
  await page
    .getByRole("textbox", { name: "User Message", exact: true })
    .fill("Question two");
  await page
    .getByRole("textbox", { name: "Character Response", exact: true })
    .fill("Answer two");
  await section(page, "behavior");
  await page
    .getByRole("combobox", { name: "Expression Style", exact: true })
    .selectOption("ROLEPLAY");
  await section(page, "basic");
  await expect(
    page.getByRole("textbox", { name: /Character Name/ }),
  ).toHaveValue("Editor companion");
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("link", { name: "Cancel", exact: true }).click();
  await expect(page).toHaveURL(/characters\/new$/);
  await expect(
    page.getByText("Unsaved character changes", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Editor companion", exact: true }),
  ).toBeVisible();
  const [saved] = await (await page.request.get(`${api}/characters`)).json();
  expect(saved.systemPrompt).toBe(original.trim());
  expect(saved.exampleDialogues).toEqual([
    { user: "Question one", assistant: "Answer one" },
    { user: "Question two", assistant: "Answer two" },
  ]);
  expect(saved.expressionStyle).toBe("ROLEPLAY");
});

test("validation reveals inactive sections and collapsed examples without losing other edits", async ({
  page,
}) => {
  await page.goto("/characters/new");
  await section(page, "system");
  await page
    .getByRole("textbox", { name: "System Prompt", exact: true })
    .fill("Keep this");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: /Character Name/ }),
  ).toBeFocused();
  await page
    .getByRole("textbox", { name: /Character Name/ })
    .fill("Invalid examples");
  await section(page, "examples");
  await page.getByRole("button", { name: "Add example", exact: true }).click();
  await section(page, "system");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "User Message", exact: true }),
  ).toBeFocused();
  await page
    .getByRole("textbox", { name: "User Message", exact: true })
    .fill("Valid question");
  await page
    .getByRole("textbox", { name: "Character Response", exact: true })
    .fill("Valid answer");
  await section(page, "system");
  await expect(
    page.getByRole("textbox", { name: "System Prompt", exact: true }),
  ).toHaveValue("Keep this");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("link", { name: "Cancel", exact: true }).click();
  await expect(page).toHaveURL(/\/characters$/);
});

for (const width of [1440, 320])
  test(`workspace navigation and Save remain usable at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 600 });
    await page.goto("/characters/new");
    const save = page.getByRole("button", { name: "Save", exact: true });
    await expect(save).toHaveCount(1);
    await expect(save).toHaveCSS("border-radius", "8px");
    await expect(save).toBeInViewport();
    const name = page.getByRole("textbox", { name: /Character Name/ });
    await name.focus();
    await expect(name).toHaveCSS("outline-style", "none");
    await expect(name).toHaveCSS("border-color", "rgb(153, 133, 207)");
    await section(page, "behavior");
    const initiative = page.getByRole("combobox", {
      name: "Character Initiative",
    });
    await initiative.focus();
    await expect(initiative).toHaveCSS("outline-style", "none");
    await expect(initiative).toHaveCSS("border-color", "rgb(153, 133, 207)");
    await section(page, "basic");
    const basic = page.locator('[role="tab"][id$="-tab-basic"]');
    await expect(basic).toHaveCSS("border-radius", "6px");
    await basic.focus();
    await page.keyboard.press("End");
    await expect(page.locator('[role="tab"][id$="-tab-system"]')).toBeFocused();
    const prompt = page.getByRole("textbox", {
      name: "System Prompt",
      exact: true,
    });
    await prompt.focus();
    await expect(prompt).toHaveCSS("outline-style", "none");
    await expect(prompt).toHaveCSS("border-color", "rgb(153, 133, 207)");
    await expect(save).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: test.info().outputPath(`editor-${width}.png`),
    });
  });

test("portrait selection survives section changes and global Save commits the image and character fields together", async ({
  page,
}) => {
  const { readFileSync } = await import("node:fs");
  const character = await (
    await page.request.post(`${api}/characters`, {
      data: { name: "Stored name" },
    })
  ).json();
  await page.goto(`/characters/${character.id}/edit`);
  await page
    .getByRole("textbox", { name: /Character Name/ })
    .fill("Draft name");
  await section(page, "appearance");
  const slot = page.getByRole("region", {
    name: "Default portrait",
    exact: true,
  });
  const chooser = slot.getByRole("button", {
    name: "Choose portrait image",
    exact: true,
  });
  const choosing = page.waitForEvent("filechooser");
  await chooser.focus();
  await chooser.press("Enter");
  await (
    await choosing
  ).setFiles({
    name: "portrait.png",
    mimeType: "image/png",
    buffer: readFileSync("../backend/src/test/resources/portraits/static.png"),
  });
  await expect(slot.getByRole("img")).toHaveAttribute("src", /^blob:/);
  const preview = await slot.getByRole("img").getAttribute("src");
  await section(page, "system");
  await section(page, "appearance");
  await expect(slot.getByRole("img")).toHaveAttribute("src", preview!);
  expect(
    (
      await (
        await page.request.get(`${api}/characters/${character.id}/portraits`)
      ).json()
    ).portraits,
  ).toEqual([]);
  expect(
    (await (await page.request.get(`${api}/characters/${character.id}`)).json())
      .name,
  ).toBe("Stored name");
  await expect(
    page.getByText("Unsaved character changes", { exact: true }),
  ).toBeVisible();
  await section(page, "basic");
  await expect(
    page.getByRole("textbox", { name: /Character Name/ }),
  ).toHaveValue("Draft name");
  await section(page, "appearance");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Draft name", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: "Portrait of Draft name" }),
  ).toHaveAttribute("src", /DEFAULT\?v=/);
});
