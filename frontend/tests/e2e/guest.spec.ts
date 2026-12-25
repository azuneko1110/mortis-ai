import type { Browser, Page } from "@playwright/test";
import {
  assistantMessages,
  editorSection,
  expect,
  input,
  test,
  userMessages,
} from "./fixtures";

const backend = "http://127.0.0.1:4199";

async function publishLuna(page: Page) {
  const response = await page.request.post(
    `${backend}/__seed/api/v1/characters`,
    { data: { name: "Luna", description: "A calm companion", avatar: "moon" } },
  );
  const { id } = (await response.json()) as { id: string };
  await page.request.put(
    `${backend}/__seed/api/v1/characters/${id}/publication`,
  );
  return id;
}

const allowGuests = (page: Page) =>
  page.request.post(`${backend}/__guest-access`, { data: { enabled: true } });

const visit = async (browser: Browser, width = 1280) => {
  const context = await browser.newContext({
    baseURL: "http://127.0.0.1:4173",
    locale: "en-US",
    viewport: { width, height: 800 },
  });
  return { context, visitor: await context.newPage() };
};

test("a visitor finds a character and chats without an account", async ({
  page,
  browser,
}) => {
  const id = await publishLuna(page);
  await allowGuests(page);
  const { context, visitor } = await visit(browser);
  try {
    await visitor.goto("/login");
    await visitor
      .getByRole("link", { name: "Chat with characters without signing in" })
      .click();
    await visitor.getByRole("link", { name: "Luna" }).click();
    await expect(visitor).toHaveURL(`/discover/${id}`);
    await expect(
      visitor.getByRole("button", { name: "Add to My Characters" }),
    ).toHaveCount(0);
    await visitor.getByRole("button", { name: "Start Chat" }).click();
    await expect(visitor).toHaveURL(/\/\?conversation=/);
    const chat = visitor.url();
    const quota = visitor.getByTestId("guest-quota");
    await expect(quota).toHaveText("10 of 10 replies left today.");
    await expect(visitor.getByRole("button", { name: /image/i })).toHaveCount(
      0,
    );
    await expect(visitor.getByRole("button", { name: "Log out" })).toHaveCount(
      0,
    );

    await input(visitor).fill("Hello");
    await visitor.getByRole("button", { name: "Send message" }).click();
    await expect(userMessages(visitor)).toContainText("Hello");
    await expect(input(visitor)).toHaveValue("");
    await page.request.post(`${backend}/__advance`);
    await expect(assistantMessages(visitor)).toContainText("demo response");
    await expect(quota).toHaveText("9 of 10 replies left today.");

    await expect(
      visitor.getByRole("link", { name: "Sign in to keep chatting" }),
    ).toHaveCount(0);

    // Opening the character again returns to the same conversation.
    await visitor.goto(`/discover/${id}`);
    await visitor.getByRole("button", { name: "Start Chat" }).click();
    await expect(visitor).toHaveURL(chat);

    await visitor.goto("/login");
    await expect(
      visitor.getByText("You are using a guest session"),
    ).toBeVisible();
    await visitor.goto("/gallery");
    await expect(visitor.getByRole("button", { name: "Upload" })).toHaveCount(
      0,
    );
  } finally {
    await context.close();
  }
});

test("the last replies of the day point to signing in", async ({
  page,
  browser,
}) => {
  const id = await publishLuna(page);
  await page.request.post(`${backend}/__guest-access`, {
    data: { enabled: true, limit: 3 },
  });
  const { context, visitor } = await visit(browser, 320);
  try {
    await visitor.goto(`/discover/${id}`);
    await visitor.getByRole("button", { name: "Start Chat" }).click();
    await expect(visitor.getByTestId("guest-quota")).toHaveText(
      "3 of 3 replies left today.",
    );
    await visitor
      .getByRole("link", { name: "Sign in to keep chatting" })
      .click();
    await expect(visitor).toHaveURL("/login");
  } finally {
    await context.close();
  }
});

test("a visitor creates a character but cannot publish it or upload portraits", async ({
  page,
  browser,
}) => {
  await allowGuests(page);
  const { context, visitor } = await visit(browser);
  try {
    await visitor.goto("/discover");
    await visitor.getByRole("button", { name: "Create Character" }).click();
    await expect(visitor).toHaveURL("/characters/new");
    await visitor.getByRole("textbox", { name: /Character Name/ }).fill("Nova");
    await visitor.getByRole("button", { name: "Save", exact: true }).click();
    await expect(visitor.getByRole("heading", { name: "Nova" })).toBeVisible();
    await expect(
      visitor.getByRole("button", { name: "Publish", exact: true }),
    ).toHaveCount(0);
    await visitor.goto(`${visitor.url()}/edit`);
    await editorSection(visitor, "appearance");
    await expect(
      visitor.getByText("Guests cannot upload images."),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});

test("the site opens on the characters, without a login page", async ({
  page,
  browser,
}) => {
  await publishLuna(page);
  await allowGuests(page);
  const { context, visitor } = await visit(browser);
  try {
    await visitor.goto("/");
    await expect(visitor).toHaveURL("/characters");
    await expect(visitor.getByRole("link", { name: "Luna" })).toBeVisible();
    await expect(
      visitor.getByRole("link", { name: "Characters", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    // A chat link belongs to an account.
    await visitor.goto("/?conversation=12345678-1234-1234-1234-123456789012");
    await expect(visitor).toHaveURL(/\/login\?returnTo=/);
    // With an account, the same page is the user's own library.
    await visitor.goto("/characters");
    await visitor.getByRole("button", { name: "Create Character" }).click();
    await expect(visitor).toHaveURL("/characters/new");
    await visitor.goto("/");
    await expect(
      visitor.getByRole("heading", { name: "Character Library" }),
    ).toBeVisible();
    await expect(visitor.getByRole("link", { name: "Luna" })).toBeVisible();
    await visitor.getByRole("link", { name: "My Characters" }).click();
    await expect(visitor.getByText("No characters yet")).toBeVisible();
  } finally {
    await context.close();
  }
});

test("without guest access, visitors are asked to sign in", async ({
  page,
  browser,
}) => {
  await publishLuna(page);
  const { context, visitor } = await visit(browser);
  try {
    await visitor.goto("/discover");
    await expect(visitor).toHaveURL(
      "/login?returnTo=%2Fcharacters%3Ftab%3Ddiscover",
    );
    await expect(
      visitor.getByRole("link", { name: /Chat with characters/ }),
    ).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("the visitor pages fit a phone", async ({ page, browser }) => {
  const id = await publishLuna(page);
  await allowGuests(page);
  const { context, visitor } = await visit(browser, 320);
  try {
    for (const path of ["/discover", `/discover/${id}`, "/gallery"]) {
      await visitor.goto(path);
      await expect(
        visitor.getByRole("navigation", { name: "Main navigation" }),
      ).toBeVisible();
      expect(
        await visitor.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
    }
  } finally {
    await context.close();
  }
});
