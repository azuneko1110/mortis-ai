import { editorSection } from "./fixtures";
import { test, expect, send, setLanguage } from "./fixtures";
import { readFileSync } from "node:fs";
const api = "http://127.0.0.1:4199";
const png = readFileSync("../backend/src/test/resources/portraits/static.png");
async function character(page: import("@playwright/test").Page) {
  const c = await (
    await page.request.post(`${api}/__seed/api/v1/characters`, {
      data: { name: "Portrait companion", avatar: "moon" },
    })
  ).json();
  await page.goto(`/characters/${c.id}/edit`);
  await editorSection(page, "appearance");
  return c;
}
test("default portrait previews, uploads, replaces, removes with keyboard confirmation and Chinese labels", async ({
  page,
}) => {
  const c = await character(page);
  const panel = page.getByRole("region", {
      name: "Character Portraits",
      exact: true,
    }),
    defaultSlot = panel.getByRole("region", {
      name: "Default portrait",
      exact: true,
    });
  await expect(
    panel.getByRole("checkbox", { name: "Enable Expression Variants" }),
  ).not.toBeChecked();
  await expect(
    panel.getByRole("region", { name: "Happy", exact: true }),
  ).toHaveCount(0);
  await defaultSlot.getByLabel("Choose portrait image").setInputFiles({
    name: "portrait.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect(defaultSlot.getByRole("img")).toHaveAttribute("src", /^blob:/);
  await defaultSlot
    .getByRole("button", { name: "Upload portrait", exact: true })
    .click();
  await expect(
    panel.getByRole("status").filter({ hasText: /^\d+ portraits? stored$/ }),
  ).toHaveText("1 portrait stored");
  await expect(defaultSlot.getByRole("img")).toHaveAttribute(
    "src",
    /resources\/portraits/,
  );
  const first = await defaultSlot.getByRole("img").getAttribute("src");
  await defaultSlot.getByLabel("Choose portrait image").setInputFiles({
    name: "replacement.png",
    mimeType: "image/png",
    buffer: png,
  });
  await defaultSlot
    .getByRole("button", { name: "Replace portrait", exact: true })
    .click();
  await expect(defaultSlot.getByRole("img")).not.toHaveAttribute("src", first!);
  await expect(defaultSlot.getByRole("img")).toHaveAttribute(
    "src",
    /resources\/portraits/,
  );
  await page.reload();
  await editorSection(page, "appearance");
  await expect(defaultSlot.getByRole("img")).toBeVisible();
  const trigger = defaultSlot.getByRole("button", {
    name: "Remove portrait",
    exact: true,
  });
  await trigger.click();
  const dialog = page.getByRole("dialog", {
    name: "Remove this portrait?",
    exact: true,
  });
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await setLanguage(page, "zh-CN");
  await editorSection(page, "appearance");
  const chinese = page.getByRole("region", { name: "角色立绘", exact: true });
  await chinese
    .getByRole("region", { name: "默认立绘", exact: true })
    .getByRole("button", { name: "移除立绘", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "移除此立绘？" })
    .getByRole("button", { name: "确认移除", exact: true })
    .click();
  await expect(
    chinese.getByRole("status").filter({ hasText: /^已保存 \d+ 张立绘$/ }),
  ).toHaveText("已保存 0 张立绘");
  expect(
    (
      await (
        await page.request.get(
          `${api}/__seed/api/v1/characters/${c.id}/portraits`,
        )
      ).json()
    ).portraits,
  ).toHaveLength(0);
});
test("optional variants persist while disabled and current mood chooses the small chat avatar", async ({
  page,
}) => {
  const c = await character(page);
  const panel = page.getByRole("region", {
    name: "Character Portraits",
    exact: true,
  });
  for (const slot of ["DEFAULT", "HAPPY"]) {
    const result = await page.request.post(
      `${api}/__seed/api/v1/characters/${c.id}/portraits/${slot}`,
      {
        multipart: {
          file: { name: "portrait.png", mimeType: "image/png", buffer: png },
        },
      },
    );
    expect(result.ok()).toBe(true);
  }
  await page.reload();
  await editorSection(page, "appearance");
  await panel
    .getByRole("checkbox", { name: "Enable Expression Variants" })
    .check();
  await expect(
    panel.getByRole("region", { name: "Happy", exact: true }),
  ).toBeVisible();
  await panel
    .getByRole("checkbox", { name: "Enable Expression Variants" })
    .uncheck();
  await expect(
    panel.getByRole("region", { name: "Happy", exact: true }),
  ).toHaveCount(0);
  expect(
    (
      await (
        await page.request.get(
          `${api}/__seed/api/v1/characters/${c.id}/portraits`,
        )
      ).json()
    ).portraits,
  ).toHaveLength(2);
  const state = await (
    await page.request.get(`${api}/__seed/api/v1/characters/${c.id}/state`)
  ).json();
  await page.request.put(`${api}/__seed/api/v1/characters/${c.id}/state`, {
    data: {
      familiarity: 0,
      trust: 0,
      stage: "STRANGER",
      mood: "HAPPY",
      intensity: 20,
      mode: "MANUAL",
      relationshipVersion: state.relationship.version,
      emotionVersion: state.emotion.version,
      settingsVersion: state.settings.version,
    },
  });
  await page.request.put(
    `${api}/__seed/api/v1/characters/${c.id}/portrait-settings`,
    {
      data: { expressionVariantsEnabled: true },
    },
  );
  const conv = await (
    await page.request.post(`${api}/__seed/api/v1/conversations`, {
      data: { title: "Portrait chat", characterId: c.id },
    })
  ).json();
  await page.goto(`/?conversation=${conv.id}`);
  const header = page.getByRole("region", {
    name: "Chat character",
    exact: true,
  });
  await expect(
    header.getByRole("img", { name: "Portrait of Portrait companion" }),
  ).toHaveAttribute("src", /\/DEFAULT\?/);
  await send(page, "Hello");
  await expect(page.getByRole("log").getByRole("img")).toHaveAttribute(
    "src",
    /\/HAPPY\?/,
  );
  await page.route(/\/resources\/portraits\/[^/]+\/HAPPY\?/, (route) =>
    route.fulfill({ status: 404, body: "" }),
  );
  await page.reload();
  await expect(header.getByRole("img")).toHaveAttribute("src", /\/DEFAULT\?/);
  await expect(page.getByRole("log").getByRole("img")).toHaveAttribute(
    "src",
    /\/DEFAULT\?/,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
test("upload failure and byte validation preserve selection and allow safe retry", async ({
  page,
}) => {
  await character(page);
  const slot = page.getByRole("region", {
    name: "Default portrait",
    exact: true,
  });
  await slot.getByLabel("Choose portrait image").setInputFiles({
    name: "empty.png",
    mimeType: "image/png",
    buffer: Buffer.alloc(0),
  });
  await expect(slot.getByRole("alert")).toContainText("nonempty");
  await expect(
    slot.getByRole("button", { name: "Upload portrait", exact: true }),
  ).toBeDisabled();
  await slot.getByLabel("Choose portrait image").setInputFiles({
    name: "portrait.png",
    mimeType: "image/png",
    buffer: png,
  });
  await page.request.post(`${api}/__fault`, {
    data: { method: "POST", path: "/DEFAULT", status: 503 },
  });
  await slot
    .getByRole("button", { name: "Upload portrait", exact: true })
    .click();
  await expect(slot.getByRole("alert")).toContainText("backend is unavailable");
  // Keep the saved status visible beside the old count during revalidation.
  await page.request.post(`${api}/__fault`, {
    data: { method: "GET", path: "/portraits", delay: 1200 },
  });
  await slot
    .getByRole("button", { name: "Upload portrait", exact: true })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Character Portraits", exact: true })
      .getByRole("status")
      .filter({ hasText: /^\d+ portraits? stored$/ }),
  ).toHaveText("1 portrait stored");
});
