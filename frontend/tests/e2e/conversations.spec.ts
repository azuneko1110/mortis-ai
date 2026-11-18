import {
  test,
  expect,
  input,
  send,
  rename,
  conversation,
  openDelete,
  assistantMessages,
  userMessages,
  finishReply,
} from "./fixtures";

test("creates and switches independent conversations", async ({ page }) => {
  await send(page, "Message in Alpha");
  await rename(page, "New chat", "Alpha");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(userMessages(page)).toHaveCount(0);
  await send(page, "Message in Beta");
  await rename(page, "New chat", "Beta");
  await conversation(page, "Alpha").click();
  await expect(userMessages(page)).toHaveCount(1);
  await expect(userMessages(page)).toContainText("Message in Alpha");
  await expect(assistantMessages(page)).toHaveCount(1);
  await conversation(page, "Beta").click();
  await expect(userMessages(page)).toHaveCount(1);
  await expect(userMessages(page)).toContainText("Message in Beta");
});

test("cancel preserves data; confirming deletion selects the remaining conversation", async ({
  page,
}) => {
  await send(page, "Keep this history");
  await rename(page, "New chat", "Keep");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await send(page, "Delete this history");
  await rename(page, "New chat", "Remove");
  const cancelled = await openDelete(page, "Remove");
  await expect(cancelled).toHaveCSS("border-radius", "12px");
  for (const action of ["Cancel", "Delete"]) {
    await expect(
      cancelled.getByRole("button", { name: action, exact: true }),
    ).toHaveCSS("border-radius", "6px");
  }
  await expect(page.locator(".icon-button").first()).toHaveCSS(
    "border-radius",
    "4px",
  );
  await expect(
    page.getByRole("button", { name: "New chat", exact: true }),
  ).toHaveCSS("border-radius", "6px");
  await cancelled.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(conversation(page, "Remove")).toBeVisible();
  await expect(userMessages(page)).toContainText("Delete this history");
  const confirmed = await openDelete(page, "Remove");
  await confirmed.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(conversation(page, "Remove")).toHaveCount(0);
  await expect(conversation(page, "Keep")).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(userMessages(page)).toContainText("Keep this history");
  await expect(
    page.getByRole("button", { name: "New chat", exact: true }),
  ).toBeFocused();
  const last = await openDelete(page, "Keep");
  await last.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Find your companion" }),
  ).toBeVisible();
  await expect(userMessages(page)).toHaveCount(0);
});

test("refresh restores both histories, renamed titles, and active selection", async ({
  page,
}) => {
  await send(page, "Persist Alpha");
  await rename(page, "New chat", "Alpha");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await send(page, "Persist Beta");
  await rename(page, "New chat", "Beta");
  await conversation(page, "Alpha").click();
  await expect(conversation(page, "Alpha")).toHaveAttribute(
    "aria-current",
    "true",
  );
  await page.reload();
  await expect(conversation(page, "Alpha")).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(userMessages(page)).toContainText("Persist Alpha");
  await expect(assistantMessages(page)).toHaveCount(1);
  await conversation(page, "Beta").click();
  await expect(userMessages(page)).toContainText("Persist Beta");
  await expect(assistantMessages(page)).toHaveCount(1);
});

test("a pending reply belongs to its originating conversation after switching", async ({
  page,
}) => {
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await rename(page, "New chat", "Origin");
  await input(page).fill("Reply to Origin only");
  await input(page).press("Enter");
  await expect(page.getByRole("status")).toBeVisible();
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(userMessages(page)).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveCount(0);
  await finishReply(page);
  await expect(assistantMessages(page)).toHaveCount(0);
  await conversation(page, "Origin").click();
  await expect(userMessages(page)).toContainText("Reply to Origin only");
  await expect(assistantMessages(page)).toHaveCount(1);
  await page.reload();
  await expect(assistantMessages(page)).toHaveCount(1);
});
