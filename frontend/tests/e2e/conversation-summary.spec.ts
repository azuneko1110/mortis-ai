import { test, expect, setLanguage } from "./fixtures";
import type { Page } from "@playwright/test";
async function openSummary(page: Page) {
  const conversation = await (
    await page.request.post(
      "http://127.0.0.1:4199/__seed/api/v1/conversations",
      {
        data: { title: "Summary chat", characterId: null },
      },
    )
  ).json();
  await page.goto(`/?conversation=${conversation.id}`);
  const header = page.getByRole("banner");
  await header.locator("summary").focus();
  await header.locator("summary").press("Enter");
  await header
    .getByRole("link", { name: "Conversation summary", exact: true })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`/conversations/${conversation.id}/summary$`),
  );
  await expect(
    page.getByRole("heading", { name: "Conversation summary", exact: true }),
  ).toBeVisible();
  return conversation.id;
}
test("summary notes preserve coverage and clearing is confirmed with keyboard focus restoration", async ({
  page,
}) => {
  const id = await openSummary(page);
  await expect(page.getByText("No summary yet.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Generate summary now", exact: true }),
  ).toBeDisabled();
  await page
    .getByLabel("Summary text", { exact: true })
    .fill("We planned a visit to the library.");
  await page
    .getByRole("button", { name: "Save summary text", exact: true })
    .click();
  await expect(page.locator('input[name="version"]').first()).toHaveValue("1");
  await page.reload();
  await expect(page.getByLabel("Summary text", { exact: true })).toHaveValue(
    "We planned a visit to the library.",
  );
  await expect(
    page.getByText("Manually edited", { exact: true }),
  ).toBeVisible();
  const saved = await (
    await page.request.get(
      `http://127.0.0.1:4199/__seed/api/v1/conversations/${id}/summary`,
    )
  ).json();
  expect(saved.coveredMessageCount).toBe(0);
  const trigger = page.getByRole("button", {
    name: "Clear summary",
    exact: true,
  });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: "Clear this conversation summary?",
  });
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "Confirm clear", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await dialog
    .getByRole("button", { name: "Confirm clear", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByLabel("Summary text", { exact: true })).toHaveValue(
    "",
  );
  await expect(page.getByText("No summary yet.")).toBeVisible();
  await expect(page.getByLabel("Summary text", { exact: true })).toBeFocused();
  expect(
    (
      await page.request.get(
        `http://127.0.0.1:4199/__seed/api/v1/conversations/${id}`,
      )
    ).status(),
  ).toBe(200);
});
test("generation is explicit, modes control availability and Chinese translations preserve summary text", async ({
  page,
}) => {
  const id = await openSummary(page);
  await page.request.post("http://127.0.0.1:4199/__summary-eligible", {
    data: { conversationId: id, count: 4 },
  });
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Generate summary now", exact: true }),
  ).toBeEnabled();
  await expect(page.getByText(/one additional paid request/)).toBeVisible();
  await page
    .getByRole("button", { name: "Generate summary now", exact: true })
    .click();
  await expect(page.getByLabel("Summary text", { exact: true })).toHaveValue(
    "- USER: A completed conversation highlight.",
  );
  await expect(
    page.getByText("AI-selected highlights", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Summary mode", { exact: true }).selectOption("OFF");
  await page
    .getByRole("button", { name: "Save summary mode", exact: true })
    .click();
  await expect(page.locator('input[name="version"]').first()).toHaveValue("2");
  await expect(
    page.getByRole("button", { name: "Generate summary now", exact: true }),
  ).toBeDisabled();
  await setLanguage(page, "zh-CN");
  await expect(
    page.getByRole("heading", { name: "对话摘要", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("摘要内容", { exact: true })).toHaveValue(
    "- USER: A completed conversation highlight.",
  );
  await expect(page.getByLabel("摘要模式", { exact: true })).toHaveValue("OFF");
});
test("summary load failures and stale writes show safe errors and retain the draft", async ({
  page,
}) => {
  await openSummary(page);
  await page.request.post("http://127.0.0.1:4199/__fault", {
    data: { method: "GET", path: "/summary", status: 503 },
  });
  await page.reload();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByLabel("Summary text", { exact: true })).toBeVisible();
  await page
    .getByLabel("Summary text", { exact: true })
    .fill("A draft that survives an error.");
  await page.request.post("http://127.0.0.1:4199/__fault", {
    data: {
      method: "PUT",
      path: "/summary",
      status: 409,
      code: "summary_conflict",
      delay: 700,
    },
  });
  await page
    .getByRole("button", { name: "Save summary text", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Updating conversation summary",
  );
  await expect(page.getByRole("alert")).toContainText(
    "Conversation summary changed",
  );
  await expect(page.getByLabel("Summary text", { exact: true })).toHaveValue(
    "A draft that survives an error.",
  );
  await page
    .getByRole("button", { name: "Save summary text", exact: true })
    .click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});
