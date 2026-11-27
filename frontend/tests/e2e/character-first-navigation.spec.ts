import { test, expect, setLanguage } from "./fixtures";

const api = "http://127.0.0.1:4199/__seed/api/v1";
for (const [width, language] of [
  [1280, "en"],
  [320, "zh-CN"],
] as const) {
  test(`character-first landing, cancel and save at ${width}px in ${language}`, async ({
    page,
  }) => {
    const creates: string[] = [];
    page.on("request", (request) => {
      if (
        request.url().endsWith("/resources/mutations") &&
        request.method() === "POST"
      )
        creates.push(request.postDataJSON().operation);
    });
    await page.goto("/");
    await expect(page).toHaveURL("/characters");
    await expect(
      page.getByRole("heading", { name: "No characters yet" }),
    ).toBeVisible();
    await setLanguage(page, language);
    await page.setViewportSize({ width, height: 844 });
    const chinese = language === "zh-CN";
    async function openEditor() {
      if (width === 320)
        await page
          .getByRole("button", { name: "打开导航", exact: true })
          .click();
      await page
        .getByRole("navigation")
        .getByRole("link", {
          name: chinese ? "新建角色" : "Create Character",
          exact: true,
        })
        .click();
      await expect(page).toHaveURL("/characters/new");
    }
    await openEditor();
    await page.locator('input[name="name"]').fill("Discard me");
    page.once("dialog", (dialog) => dialog.accept());
    await page
      .getByRole("link", { name: chinese ? "取消" : "Cancel", exact: true })
      .click();
    await expect(page).toHaveURL("/characters");
    expect(await (await page.request.get(api + "/characters")).json()).toEqual(
      [],
    );
    expect(creates).toEqual([]);
    await openEditor();
    await page.locator('input[name="name"]').fill("Luna");
    await page
      .getByRole("button", { name: chinese ? "保存" : "Save", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Luna", exact: true }),
    ).toBeVisible();
    expect(creates).toEqual(["character.create"]);
    expect(
      await (await page.request.get(api + "/conversations")).json(),
    ).toEqual([]);
  });
}
