import {
  test,
  expect,
  input,
  send,
  rename,
  conversation,
  assistantMessages,
  userMessages,
  finishReply,
  setLanguage,
} from "./fixtures";
import type { Page } from "@playwright/test";
const api = "http://127.0.0.1:4199";
const fault = (page: Page, value: unknown) =>
  page.request.post(`${api}/__fault`, { data: value });
const messages = async (page: Page, id: string) =>
  (
    await page.request.get(`${api}/__seed/api/v1/conversations/${id}/messages`)
  ).json();

test("backend unavailable is translated, preserves legacy data, and safe retry recovers", async ({
  page,
}) => {
  await page.evaluate(() =>
    localStorage.setItem("mortis-ai:characters:v1", "{legacy-kept}"),
  );
  await fault(page, { method: "GET", path: "/characters", status: 503 });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("backend is unavailable");
  await expect(
    page.getByRole("button", { name: "New chat", exact: true }).first(),
  ).toBeDisabled();
  await setLanguage(page, "zh-CN");
  // Finish any language/navigation revalidation before arming a one-shot fault.
  await page.goto("/");
  await expect(
    page.getByRole("region", { name: "暂无对话", exact: true }),
  ).toBeVisible();
  // Settings navigation may recover the earlier read; exercise a fresh failure in Chinese.
  await fault(page, { method: "GET", path: "/characters", status: 503 });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("无法连接后端");
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(
    await page.evaluate(() => localStorage.getItem("mortis-ai:characters:v1")),
  ).toBe("{legacy-kept}");
  expect(
    await (await page.request.get(`${api}/__seed/api/v1/characters`)).json(),
  ).toEqual([]);
});

test("failed USER save preserves input, retries the same conversation, and never fabricates a reply", async ({
  page,
}) => {
  await fault(page, {
    method: "POST",
    path: "/messages",
    role: "USER",
    status: 503,
  });
  await input(page).fill("Keep this unsent text");
  await input(page).press("Enter");
  await expect(page.getByRole("alert")).toContainText("backend is unavailable");
  await expect(input(page)).toHaveValue("Keep this unsent text");
  await expect(userMessages(page)).toHaveCount(0);
  await expect(assistantMessages(page)).toHaveCount(0);
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
  await expect(userMessages(page)).toHaveCount(1);
  await finishReply(page);
  await expect(assistantMessages(page)).toHaveCount(1);
  expect(
    await (await page.request.get(`${api}/__seed/api/v1/conversations`)).json(),
  ).toHaveLength(1);
});

test("failed ASSISTANT save reports failure and retains only the confirmed user message after refresh", async ({
  page,
}) => {
  await fault(page, {
    method: "POST",
    path: "/messages",
    role: "ASSISTANT",
    status: 500,
  });
  await input(page).fill("Saved user");
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
  await expect(userMessages(page)).toHaveCount(1);
  await finishReply(page);
  await expect(page.getByRole("alert")).toContainText("could not be completed");
  await expect(assistantMessages(page)).toHaveCount(0);
  await page.reload();
  await expect(userMessages(page)).toHaveCount(1);
  await expect(assistantMessages(page)).toHaveCount(0);
});

test("rapid message submissions create one USER and one ASSISTANT record", async ({
  page,
}) => {
  await input(page).fill("Only once");
  await page
    .getByRole("form", { name: "Message composer" })
    .evaluate((form) => {
      (form as HTMLFormElement).requestSubmit();
      (form as HTMLFormElement).requestSubmit();
    });
  await expect(input(page)).toHaveValue("");
  await expect(userMessages(page)).toHaveCount(1);
  await finishReply(page);
  await expect(assistantMessages(page)).toHaveCount(1);
  const id = new URL(page.url()).searchParams.get("conversation")!;
  expect(
    (await messages(page, id)).map((m: { role: string }) => m.role),
  ).toEqual(["USER", "ASSISTANT"]);
});

test("switching while USER persistence is pending keeps both records in the origin", async ({
  page,
}) => {
  await page
    .getByRole("button", { name: "New chat", exact: true })
    .first()
    .click();
  await rename(page, "New chat", "Origin");
  const origin = new URL(page.url()).searchParams.get("conversation")!;
  await fault(page, {
    method: "POST",
    path: "/messages",
    role: "USER",
    delay: 600,
  });
  await input(page).fill("Origin only");
  await input(page).press("Enter");
  await expect(input(page)).toHaveAttribute("readonly", "");
  await page
    .getByRole("button", { name: "New chat", exact: true })
    .first()
    .click();
  await expect(page).not.toHaveURL(new RegExp(origin));
  await expect
    .poll(async () => {
      await page.request.post(`${api}/__advance`);
      await page.clock.runFor(1100);
      return (await messages(page, origin)).length;
    })
    .toBe(2);
  await expect(userMessages(page)).toHaveCount(0);
  await expect(assistantMessages(page)).toHaveCount(0);
  await conversation(page, "Origin").click();
  await expect(userMessages(page)).toContainText("Origin only");
  await expect(assistantMessages(page)).toHaveCount(1);
});

test("failed character save retains fields and supports a successful retry", async ({
  page,
}) => {
  await page.goto("/characters/new");
  await page
    .getByRole("textbox", { name: /Character Name/ })
    .fill("Retained companion");
  await fault(page, { method: "POST", path: "/characters", status: 400 });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("values were rejected");
  await expect(
    page.getByRole("textbox", { name: /Character Name/ }),
  ).toHaveValue("Retained companion");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Retained companion", exact: true }),
  ).toBeVisible();
});

test("failed rename stays open with its draft and can be retried", async ({
  page,
}) => {
  await send(page, "History");
  await page
    .getByLabel("Actions for New chat", { exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Rename conversation",
    exact: true,
  });
  await dialog.getByRole("textbox").fill("Retain title");
  await fault(page, { method: "PUT", status: 500 });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    "could not be completed",
  );
  await expect(dialog.getByRole("textbox")).toHaveValue("Retain title");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(conversation(page, "Retain title")).toBeVisible();
});

test("missing conversation shows a safe error and does not permit writes", async ({
  page,
}) => {
  await page.goto("/?conversation=12345678-1234-1234-1234-123456789012");
  await expect(page.getByRole("alert")).toContainText("no longer exists");
  await input(page).fill("Do not save");
  await expect(
    page.getByRole("button", { name: "Send message", exact: true }),
  ).toBeDisabled();
});

test("history loading announces progress before confirmed messages render", async ({
  page,
}) => {
  await send(page, "Load this history");
  const id = new URL(page.url()).searchParams.get("conversation")!;
  await page.getByRole("link", { name: "Characters", exact: true }).click();
  await fault(page, {
    method: "GET",
    path: `/${id}/messages/window`,
    delay: 600,
  });
  await conversation(page, "New chat").click();
  await expect(page.getByRole("status")).toContainText("Loading");
  await expect(userMessages(page)).toContainText("Load this history");
  await expect(page.getByRole("status")).toHaveCount(0);
});

test("failed conversation deletion retains the dialog and history until retry succeeds", async ({
  page,
}) => {
  await send(page, "Keep until confirmed");
  await page
    .getByLabel("Actions for New chat", { exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Delete conversation?",
    exact: true,
  });
  await fault(page, { method: "DELETE", status: 503 });
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    "backend is unavailable",
  );
  await expect(userMessages(page)).toContainText("Keep until confirmed");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(userMessages(page)).toHaveCount(0);
});

test("deleting a conversation during a mock wait prevents a late assistant append", async ({
  page,
}) => {
  await input(page).fill("Delete pending reply");
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
  await expect(userMessages(page)).toHaveCount(1);
  const id = new URL(page.url()).searchParams.get("conversation")!;
  await page
    .getByLabel("Actions for New chat", { exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.clock.runFor(1100);
  expect(
    (
      await page.request.get(
        `${api}/__seed/api/v1/conversations/${id}/messages`,
      )
    ).status(),
  ).toBe(404);
  await expect(assistantMessages(page)).toHaveCount(0);
});

test("a failed USER save retains its originating draft after switching conversations", async ({
  page,
}) => {
  await page
    .getByRole("button", { name: "New chat", exact: true })
    .first()
    .click();
  await rename(page, "New chat", "Draft origin");
  await fault(page, {
    method: "POST",
    path: "/messages",
    role: "USER",
    delay: 600,
    status: 503,
  });
  const failure = page.waitForResponse(
    (response) =>
      response.url().endsWith("/resources/generate") &&
      response.status() === 503,
  );
  await input(page).fill("Unsent origin draft");
  await input(page).press("Enter");
  await expect(input(page)).toHaveAttribute("readonly", "");
  await page
    .getByRole("button", { name: "New chat", exact: true })
    .first()
    .click();
  await failure;
  await expect(input(page)).not.toHaveAttribute("readonly", "");
  await expect(input(page)).toHaveValue("");
  await conversation(page, "Draft origin").click();
  await expect(input(page)).toHaveValue("Unsent origin draft");
  await expect(page.getByRole("alert")).toContainText("backend is unavailable");
  await expect(userMessages(page)).toHaveCount(0);
});

test("failed Start Chat is visible on mobile and can be retried", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/characters/new");
  await page
    .getByRole("textbox", { name: /Character Name/ })
    .fill("Mobile failure");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Mobile failure", exact: true }),
  ).toBeVisible();
  await fault(page, { method: "POST", path: "/conversations", status: 503 });
  await page.getByRole("button", { name: "Start Chat", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("backend is unavailable");
  await page.getByRole("button", { name: "Start Chat", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Chat character", exact: true }),
  ).toContainText("Mobile failure");
});
