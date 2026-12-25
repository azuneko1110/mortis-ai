import {
  test as base,
  expect,
  type Page,
  type Locator,
} from "@playwright/test";

// Playwright gives every test a fresh context/localStorage. Do not clear storage
// in an init script: that would also erase the data on refresh tests.
export const test = base.extend({
  page: async ({ page }, use) => {
    await page.request.post("http://127.0.0.1:4199/__reset");
    await authenticate(page);
    await page.clock.install({ time: new Date("2026-11-12T12:00:00Z") });
    await page.goto("/");
    await expect(
      page
        .getByRole("button", {
          name: "Log out",
          exact: true,
          includeHidden: true,
        })
        .first(),
    ).toBeEnabled();
    // Freeze after hydration, before any send. Advance the actual mock timer
    // explicitly; pending assertions no longer race the one-second response.
    await page.clock.pauseAt(new Date("2026-11-12T12:01:00Z"));
    await use(page);
  },
});
export { expect };

async function seedGeneric(page: Page) {
  const response = await page.request.post(
    "http://127.0.0.1:4199/__seed/api/v1/conversations",
    { data: { title: "New chat", characterId: null } },
  );
  expect(response.ok()).toBe(true);
  return (await response.json()).id as string;
}

export async function openGeneric(page: Page) {
  await page.goto(`/?conversation=${await seedGeneric(page)}`);
}

export const chatTest = test.extend({
  page: async ({ page }, use) => {
    await openGeneric(page);
    await use(page);
  },
});

// Navigate through the sidebar so an in-flight reply stays mounted.
export async function switchToGeneric(page: Page) {
  const id = await seedGeneric(page);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await conversation(page, "New chat").click();
  await expect(page).toHaveURL(`/?conversation=${id}`);
}

// Check the browser's actual keyboard-focus indicator without fixing its color,
// radius, or the choice between an outline and a focus ring.
export async function expectVisibleFocus(control: Locator) {
  await expect(control).toBeFocused();
  expect(
    await control.evaluate((element) => {
      const style = getComputedStyle(element);
      return (
        (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) ||
        style.boxShadow !== "none"
      );
    }),
  ).toBe(true);
}

export async function authenticate(page: Page) {
  const response = await page.request.get("/auth/csrf");
  expect(response.ok()).toBe(true);
  const { token } = await response.json();
  const login = await page.request.post("/auth/login", {
    headers: { "X-CSRF-TOKEN": token },
    data: { email: "member@example.test", password: "fixture-password" },
  });
  expect(login.status()).toBe(200);
}

export const input = (page: Page) =>
  page.getByRole("textbox", { name: "Your message", exact: true });
export const userMessages = (page: Page) =>
  page.getByRole("article", { name: "Your message", exact: true });
export const assistantMessages = (page: Page) =>
  page.getByRole("article", { name: "Assistant message", exact: true });
/**
 * The typing indicator inside the conversation transcript (English or Chinese UI).
 * Scoped to the transcript so the layout's transient "Loading…" status during a
 * client navigation cannot cause a strict-mode match of two status elements.
 */
export const typingIndicator = (page: Page) =>
  page
    .getByRole("region", { name: /^(Conversation history|对话记录)$/ })
    .getByRole("status");
export const navigation = (page: Page) =>
  page.getByRole("navigation", { name: "Main navigation", exact: true });
export const conversation = (page: Page, title: string) =>
  navigation(page)
    .getByRole("list")
    .getByRole("button", { name: title, exact: true });
export const actions = (page: Page, title: string) =>
  // Native summary is a disclosure; Chromium/Playwright does not expose it as
  // role=button consistently. Locate its semantic element and accessible label.
  navigation(page)
    .locator("summary")
    .and(page.getByLabel(`Actions for ${title}`, { exact: true }));

export async function finishReply(page: Page) {
  await expect(input(page)).not.toHaveAttribute("readonly", "");
  await page.request.post("http://127.0.0.1:4199/__advance");
  await page.clock.runFor(1100);
  await expect(page.getByRole("status")).toHaveCount(0);
}

export async function send(page: Page, content: string) {
  await input(page).fill(content);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(userMessages(page).last()).toContainText(content);
  await expect(input(page)).toHaveValue("");
  await finishReply(page);
  await expect(assistantMessages(page).last()).toContainText(
    "This is a local demo response",
  );
}

export async function rename(page: Page, oldTitle: string, newTitle: string) {
  await actions(page, oldTitle).click();
  await navigation(page)
    .getByRole("button", { name: "Rename", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Rename conversation",
    exact: true,
  });
  await dialog
    .getByRole("textbox", { name: "Conversation title" })
    .fill(newTitle);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(conversation(page, newTitle)).toBeVisible();
}

export async function openDelete(page: Page, title: string) {
  await actions(page, title).click();
  await navigation(page)
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  return page.getByRole("dialog", {
    name: "Delete conversation?",
    exact: true,
  });
}

// Exercise the actual Settings UI, then return through client navigation to the prior screen.
export async function setLanguage(
  page: Page,
  language: "en" | "zh-CN" | "AUTO",
) {
  const previous = page.url();
  let steps = 1;
  if (new URL(previous).pathname !== "/settings") {
    const settings = page.getByRole("link", { name: /^(Settings|设置)$/ });
    // Phones show Settings only on the main pages: follow the back links there.
    while (!(await settings.isVisible())) {
      const { pathname } = new URL(page.url());
      await page.locator("header a").first().click();
      await expect(page).not.toHaveURL((url) => url.pathname === pathname);
      steps++;
    }
    await settings.click();
  }
  await choose(
    page.getByRole("radiogroup", { name: /^(Language|语言)$/ }),
    language === "en"
      ? "ENGLISH"
      : language === "zh-CN"
        ? "SIMPLIFIED_CHINESE"
        : "AUTO",
  );
  if (language !== "AUTO")
    await expect(page.locator("html")).toHaveAttribute("lang", language);
  if (new URL(previous).pathname !== "/settings") {
    while (steps--) await page.goBack();
    await expect(page).toHaveURL(previous);
  }
}

/** Selects an option of a radio group by its value. */
export const choose = (group: Locator, value: string) =>
  group.locator(`input[value="${value}"]`).check();
/** The checked option of a radio group. */
export const chosen = (group: Locator) => group.locator("input:checked");

export async function editorSection(
  page: Page,
  name: "basic" | "appearance" | "behavior" | "examples" | "system",
) {
  await page.locator(`[role="tab"][id$="-tab-${name}"]`).click();
}

export async function openCharacter(page: Page) {
  const response = await page.request.post(
    "http://127.0.0.1:4199/__seed/api/v1/characters",
    { data: { name: "Luna", avatar: "moon" } },
  );
  await page.goto(`/characters/${(await response.json()).id}`);
}
