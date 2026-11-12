import {
  test,
  expect,
  input,
  userMessages,
  assistantMessages,
  finishReply,
} from "./fixtures";

test("renders the welcome screen and named composer", async ({ page }) => {
  await expect(
    page.getByRole("heading", { name: "Welcome to Mortis AI" }),
  ).toBeVisible();
  await expect(
    page.getByRole("form", { name: "Message composer" }),
  ).toBeVisible();
  await expect(input(page)).toBeEditable();
  await expect(
    page.getByRole("button", { name: "Send message" }),
  ).toBeDisabled();
});

test("click sends immediately, clears input, and shows exactly one delayed reply", async ({
  page,
}) => {
  await input(page).fill("Hello, Mortis!");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(userMessages(page)).toHaveCount(1);
  await expect(userMessages(page)).toContainText("Hello, Mortis!");
  await expect(input(page)).toHaveValue("");
  await expect(assistantMessages(page)).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveText("Assistant is typing…");
  await input(page).fill("A draft while waiting");
  await expect(
    page.getByRole("button", { name: "Send message" }),
  ).toBeDisabled();
  await input(page).press("Enter");
  await expect(userMessages(page)).toHaveCount(1);
  await finishReply(page);
  await expect(assistantMessages(page)).toHaveCount(1);
  await expect(assistantMessages(page)).toContainText(
    "This is a local demo response",
  );
  await expect(input(page)).toHaveValue("A draft while waiting");
  await expect(
    page.getByRole("button", { name: "Send message" }),
  ).toBeEnabled();
});

test("empty and whitespace messages cannot be sent with Enter or the button", async ({
  page,
}) => {
  for (const value of ["", "   \n  "]) {
    await input(page).fill(value);
    await expect(
      page.getByRole("button", { name: "Send message" }),
    ).toBeDisabled();
    await input(page).press("Enter");
    await expect(userMessages(page)).toHaveCount(0);
    await expect(assistantMessages(page)).toHaveCount(0);
  }
});

test("Shift+Enter inserts a newline and Enter submits the multiline message", async ({
  page,
}) => {
  await input(page).fill("First line");
  await input(page).press("Shift+Enter");
  await input(page).pressSequentially("Second line");
  await expect(input(page)).toHaveValue("First line\nSecond line");
  await expect(userMessages(page)).toHaveCount(0);
  await input(page).press("Enter");
  await expect(userMessages(page)).toContainText("First line\nSecond line");
  await expect(input(page)).toHaveValue("");
  await expect(input(page)).toBeFocused();
  await finishReply(page);
  await expect(assistantMessages(page)).toHaveCount(1);
});
