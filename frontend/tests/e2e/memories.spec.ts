import { test, expect, setLanguage } from "./fixtures";
import type { Page } from "@playwright/test";
async function openMemory(page: Page) {
  const character = await (
    await page.request.post("http://127.0.0.1:4199/__seed/api/v1/characters", {
      data: {
        name: "Memory Persona",
        description: "Calm",
        personality: "Kind",
        systemPrompt: "Brief",
        avatar: "moon",
      },
    })
  ).json();
  await page.goto(`/characters/${character.id}`);
  await page
    .getByRole("link", { name: "Character memories", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Character memories", exact: true }),
  ).toBeVisible();
  return character.id;
}
test("manual memories can be created, edited, deleted and extraction toggled without losing saved data", async ({
  page,
}) => {
  const characterId = await openMemory(page);
  await expect(page.getByText("No memories yet.")).toBeVisible();
  await page.getByRole("button", { name: "Add memory", exact: true }).click();
  const add = page.getByRole("region", { name: "Add memory", exact: true });
  await add.getByLabel("Memory content").fill("Prefers quiet libraries");
  await add.getByRole("button", { name: "Add memory", exact: true }).click();
  const saved = page.getByRole("region", { name: "Saved memories" });
  await expect(
    saved.getByText("Prefers quiet libraries", { exact: true }),
  ).toBeVisible();
  await expect(add).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "Saved memories", exact: true }),
  ).toBeFocused();
  await expect(saved).toContainText("User preference · Manual");
  await saved.getByRole("button", { name: "Edit memory", exact: true }).click();
  await saved.getByLabel("Memory content").fill("Prefers large libraries");
  await saved.getByRole("button", { name: "Save memory", exact: true }).click();
  await expect(
    saved.getByText("Prefers large libraries", { exact: true }),
  ).toBeVisible();
  const toggle = page.getByLabel("Memory extraction mode", {
    exact: true,
  });
  await expect(toggle).toHaveValue("OFF");
  await toggle.selectOption("RULE_BASED");
  await page
    .getByRole("button", { name: "Save memory settings", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(
              `http://127.0.0.1:4199/__seed/api/v1/characters/${characterId}/memory-settings`,
            )
          ).json()
        ).autoExtraction,
    )
    .toBe(true);
  await page.reload();
  await expect(toggle).toHaveValue("RULE_BASED");
  await toggle.selectOption("OFF");
  await page
    .getByRole("button", { name: "Save memory settings", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(
              `http://127.0.0.1:4199/__seed/api/v1/characters/${characterId}/memory-settings`,
            )
          ).json()
        ).autoExtraction,
    )
    .toBe(false);
  await page.reload();
  await expect(toggle).toHaveValue("OFF");
  await expect(saved).toContainText("Prefers large libraries");
  await saved
    .getByRole("button", { name: "Delete memory", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Delete this memory?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Confirm deletion" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText("No memories yet.")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Saved memories", exact: true }),
  ).toBeFocused();
});
test("memory load and save failures are recoverable and pending state preserves the draft", async ({
  page,
}) => {
  const id = await openMemory(page);
  await page.request.post("http://127.0.0.1:4199/__fault", {
    data: { method: "GET", path: "/memories", status: 503 },
  });
  await page.reload();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByText("No memories yet.")).toBeVisible();
  await page.request.post("http://127.0.0.1:4199/__fault", {
    data: { method: "POST", path: "/memories", delay: 900, status: 503 },
  });
  await page.getByRole("button", { name: "Add memory", exact: true }).click();
  const content = page.getByLabel("Memory content");
  await content.fill("Draft survives an outage");
  await page.getByRole("button", { name: "Add memory", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Updating memories");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(content).toHaveValue("Draft survives an outage");
  await expect(content).toBeFocused();
  await page.getByRole("button", { name: "Add memory", exact: true }).click();
  await expect(
    page.getByText("Draft survives an outage", { exact: true }),
  ).toBeVisible();
  await page.goto(`/characters/${id}/memories`);
  await expect(
    page.getByText("Draft survives an outage", { exact: true }),
  ).toBeVisible();
});
test("memory controls support Chinese and keyboard confirmation with Escape and focus restoration", async ({
  page,
}) => {
  await openMemory(page);
  await page.getByRole("button", { name: "Add memory", exact: true }).click();
  await page.getByLabel("Memory content").fill("喜欢爵士乐");
  await page.getByRole("button", { name: "Add memory", exact: true }).click();
  await expect(page.getByText("喜欢爵士乐", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Delete memory", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "Confirm deletion" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Delete memory", exact: true }),
  ).toBeFocused();
  await setLanguage(page, "zh-CN");
  await expect(
    page.getByRole("heading", { name: "角色记忆", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("记忆提取模式")).toHaveValue("OFF");
  await expect(
    page.getByRole("region", { name: "已保存的记忆" }),
  ).toContainText("用户偏好 · 手动添加");
  await expect(page.getByText("喜欢爵士乐", { exact: true })).toBeVisible();
});

test("paid extraction mode requires an explicit action and semantic controls reflect global configuration", async ({
  page,
}) => {
  await openMemory(page);
  const mode = page.getByLabel("Memory extraction mode", { exact: true });
  await expect(mode).toHaveValue("OFF");
  await expect(
    page.getByRole("button", { name: "Extract memories now" }),
  ).toBeHidden();
  await page.getByText("Advanced memory tools", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Extract memories now", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Index next 10 memories", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByText(/Semantic retrieval is disabled globally/),
  ).toBeVisible();
  await mode.selectOption("LLM_ASSISTED");
  await page
    .getByRole("button", { name: "Save memory settings", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Extract memories now", exact: true }),
  ).toBeEnabled();
  await expect(page.getByText(/one additional paid request/)).toBeVisible();
  await setLanguage(page, "zh-CN");
  await expect(page.getByLabel("记忆提取模式")).toHaveValue("LLM_ASSISTED");
  await page.getByText("高级记忆工具", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "立即提取记忆", exact: true }),
  ).toBeEnabled();
});

for (const width of [320, 1440]) {
  test(`disclosures keep the draft private to the page and fields fit at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const id = await openMemory(page);
    const requests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes(`/characters/${id}/memories.data`))
        requests.push(request.method());
    });
    const trigger = page.getByRole("button", {
      name: "Add memory",
      exact: true,
    });
    const form = page.getByRole("region", { name: "Add memory", exact: true });
    await expect(page.getByText("0 of 200 memories")).toBeVisible();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await page.screenshot({
      path: test.info().outputPath(`memory-workspace-${width}.png`),
    });
    await trigger.click();
    await expect(form.getByLabel("Memory category")).toBeFocused();
    await form.getByLabel("Memory category").selectOption("SHARED_EXPERIENCE");
    await form.getByRole("button", { name: "Add memory" }).click();
    await expect(form.getByRole("alert")).toHaveText(
      "Enter some memory content.",
    );
    const field = form.getByLabel("Memory content");
    await expect(field).toBeFocused();
    await expect(field).toHaveCSS("border-radius", "12px");
    await expect(field).toHaveCSS("border-top-color", "rgb(153, 133, 207)");
    await expect(field).toHaveAttribute("maxlength", "1000");
    await field.fill("A shared rehearsal");
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(trigger).toBeFocused();
    const advanced = page
      .locator("summary")
      .filter({ hasText: "Advanced memory tools" });
    await advanced.focus();
    await advanced.press("Enter");
    await expect(
      page.getByRole("button", { name: "Refresh status" }),
    ).toBeVisible();
    await advanced.press("Enter");
    await trigger.click();
    await expect(form.getByLabel("Memory category")).toHaveValue(
      "SHARED_EXPERIENCE",
    );
    await expect(field).toHaveValue("A shared rehearsal");
    expect(
      await page
        .locator(".memory-workspace")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    expect(requests).toEqual([]);
    await form
      .getByRole("button", { name: "Add memory" })
      .evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
      });
    await expect(page.getByText("1 of 200 memories")).toBeVisible();
    expect(requests.filter((m) => m === "POST")).toHaveLength(1);
    await expect(
      page.getByRole("listitem").filter({ hasText: "A shared rehearsal" }),
    ).toContainText("Shared experience");
    await trigger.click();
    await expect(field).toHaveValue("");
    await expect(form.getByLabel("Memory category")).toHaveValue(
      "USER_PREFERENCE",
    );
  });
}

test("refreshing indexing status preserves an open draft across a temporary load error", async ({
  page,
}) => {
  await openMemory(page);
  await page.getByRole("button", { name: "Add memory", exact: true }).click();
  const content = page.getByLabel("Memory content", { exact: true });
  await content.fill("Keep this unsaved memory");
  await page.getByText("Advanced memory tools", { exact: true }).click();
  await page.request.post("http://127.0.0.1:4199/__fault", {
    data: { method: "GET", path: "/memories", status: 503 },
  });
  await page.getByRole("button", { name: "Refresh status" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(content).toHaveValue("Keep this unsaved memory");
  await expect(
    page.getByRole("button", { name: "Add memory", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(content).toHaveValue("Keep this unsaved memory");
  await expect(
    page.getByRole("button", { name: "Add memory", exact: true }),
  ).toBeEnabled();
});
