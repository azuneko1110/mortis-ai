import {
  chatTest as test,
  expect,
  input,
  userMessages,
  assistantMessages,
  finishReply,
  typingIndicator,
} from "./fixtures";

test("click saves a message, clears input, and shows exactly one delayed reply", async ({
  page,
}) => {
  await input(page).fill("Hello, Mortis!");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(userMessages(page)).toHaveCount(1);
  await expect(userMessages(page)).toContainText("Hello, Mortis!");
  await expect(input(page)).toHaveValue("");
  await expect(assistantMessages(page)).toHaveCount(0);
  await expect(typingIndicator(page)).toHaveText("Assistant is typing…");
  await input(page).fill("A draft while waiting");
  await expect(
    page.getByRole("button", { name: "Stop generating", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Send message", exact: true }),
  ).toHaveCount(0);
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
  await page.reload();
  await expect(userMessages(page)).toContainText("Hello, Mortis!");
  await expect(assistantMessages(page)).toHaveCount(1);
  await expect(input(page)).toBeEditable();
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

test("IME composition stays unsent; Shift+Enter adds a newline and ordinary Enter submits", async ({
  page,
}) => {
  let submissions = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().endsWith("/resources/generate")
    )
      submissions++;
  });
  for (const text of ["中文输入", "日本語入力"]) {
    await input(page).fill(text);
    for (const properties of [
      { keyCode: 13, isComposing: true },
      { keyCode: 229 },
    ]) {
      await input(page).dispatchEvent("keydown", {
        key: "Enter",
        code: "Enter",
        ...properties,
      });
      await expect(userMessages(page)).toHaveCount(0);
      await expect(input(page)).toHaveValue(text);
      expect(submissions).toBe(0);
    }
  }
  // Submit the unchanged IME draft first: replacing it with a new input value
  // could conceal a composition guard that incorrectly remains latched.
  await input(page).press("Enter");
  await expect(userMessages(page)).toContainText("日本語入力");
  await expect(input(page)).toHaveValue("");
  await finishReply(page);
  expect(submissions).toBe(1);
  await input(page).fill("First line");
  await input(page).press("Shift+Enter");
  await input(page).pressSequentially("Second line");
  await expect(input(page)).toHaveValue("First line\nSecond line");
  await expect(userMessages(page)).toHaveCount(1);
  await input(page).press("Enter");
  await expect(userMessages(page).last()).toContainText(
    "First line\nSecond line",
  );
  await expect(input(page)).toHaveValue("");
  await expect(input(page)).toBeFocused();
  await finishReply(page);
  await expect(assistantMessages(page)).toHaveCount(2);
  expect(submissions).toBe(2);
  await page.reload();
  await expect(userMessages(page).first()).toContainText("日本語入力");
  await expect(userMessages(page).last()).toContainText(
    "First line\nSecond line",
  );
  await expect(assistantMessages(page)).toHaveCount(2);
  await expect(
    page.getByRole("form", { name: "Message composer" }),
  ).toBeVisible();
});
