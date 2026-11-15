import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
async function openState(page: Page) {
  const c = await (
    await page.request.post("http://127.0.0.1:4199/api/v1/characters", {
      data: {
        name: "State companion",
        description: "Quiet",
        personality: "Reserved",
        systemPrompt: "Use Chinese",
        avatar: "moon",
      },
    })
  ).json();
  await page.goto(`/characters/${c.id}`);
  await page
    .getByRole("link", { name: "Relationship and mood", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Relationship and mood", exact: true }),
  ).toBeVisible();
  return c.id;
}
test("manual relationship and mood persist while evaluation needs explicit opt-in", async ({
  page,
}) => {
  const id = await openState(page);
  await expect(page.getByLabel("State evaluation mode")).toHaveValue("MANUAL");
  await expect(
    page.getByRole("button", { name: "Evaluate completed turns", exact: true }),
  ).toBeDisabled();
  await page.getByLabel("Familiarity", { exact: true }).fill("15");
  await page.getByLabel("Trust", { exact: true }).fill("20");
  await page
    .getByLabel("Relationship stage", { exact: true })
    .selectOption("ACQUAINTANCE");
  await page.getByLabel("Current mood", { exact: true }).selectOption("CALM");
  await page.getByLabel("Mood intensity", { exact: true }).fill("30");
  await page.getByLabel("State evaluation mode").selectOption("LLM_ASSISTED");
  await page
    .getByRole("button", { name: "Save character state", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(
              `http://127.0.0.1:4199/api/v1/characters/${id}/state`,
            )
          ).json()
        ).settings.mode,
    )
    .toBe("LLM_ASSISTED");
  await page.reload();
  await expect(page.getByLabel("Familiarity", { exact: true })).toHaveValue(
    "15",
  );
  await expect(page.getByLabel("Current mood", { exact: true })).toHaveValue(
    "CALM",
  );
  await expect(
    page.getByRole("button", { name: "Evaluate completed turns", exact: true }),
  ).toBeEnabled();
  await expect(page.getByText(/One additional paid request/)).toBeVisible();
  await page
    .getByRole("combobox", { name: "Interface language" })
    .selectOption("zh-CN");
  await expect(
    page.getByRole("heading", { name: "关系与情绪", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("熟悉度", { exact: true })).toHaveValue("15");
  await expect(page.getByLabel("当前情绪", { exact: true })).toHaveValue(
    "CALM",
  );
});
test("reset confirmation supports keyboard Escape focus and restores neutral manual defaults", async ({
  page,
}) => {
  await openState(page);
  await page.getByLabel("Familiarity", { exact: true }).fill("8");
  await page
    .getByRole("button", { name: "Save character state", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Save character state", exact: true }),
  ).toBeEnabled();
  await expect(
    page.locator('input[name="relationshipVersion"]').first(),
  ).toHaveValue("1");
  const trigger = page.getByRole("button", {
    name: "Reset character state",
    exact: true,
  });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: "Reset relationship and mood?",
  });
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "Confirm reset", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await dialog
    .getByRole("button", { name: "Confirm reset", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByLabel("Familiarity", { exact: true })).toHaveValue(
    "0",
  );
  await expect(page.getByLabel("Current mood", { exact: true })).toHaveValue(
    "NEUTRAL",
  );
  await expect(page.getByLabel("State evaluation mode")).toHaveValue("MANUAL");
  await expect(trigger).toBeFocused();
});
test("state load outages and stale writes show safe retryable errors without discarding drafts", async ({
  page,
}) => {
  await openState(page);
  await page.request.post("http://127.0.0.1:4199/__fault", {
    data: { method: "GET", path: "/state", status: 503 },
  });
  await page.reload();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByLabel("Familiarity", { exact: true })).toBeVisible();
  await page.getByLabel("Familiarity", { exact: true }).fill("7");
  await page.request.post("http://127.0.0.1:4199/__fault", {
    data: {
      method: "PUT",
      path: "/state",
      status: 409,
      code: "state_conflict",
      delay: 700,
    },
  });
  await page
    .getByRole("button", { name: "Save character state", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Updating character state",
  );
  await expect(page.getByRole("alert")).toContainText(
    "Character state changed",
  );
  await expect(page.getByLabel("Familiarity", { exact: true })).toHaveValue(
    "7",
  );
  await page
    .getByRole("button", { name: "Save character state", exact: true })
    .click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});
