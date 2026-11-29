import { openGeneric } from "./fixtures";
import { editorSection } from "./fixtures";
import { test, expect, type Page } from "@playwright/test";
import { authenticate, send, conversation, setLanguage } from "./fixtures";
// Settings also holds the chat style dropdown; these tests target the language one.
const languageSelect = { name: /^(Language|语言)$/ };
const api = "http://127.0.0.1:4199";
const cookieName = "mortis-ai.ui-language";
test.beforeEach(async ({ page }) => {
  await page.request.post(`${api}/__reset`);
  await authenticate(page);
});
function hydrationErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      /hydration|Minified React error #(418|419|421|422|423|425)/i.test(
        message.text(),
      )
    )
      errors.push(message.text());
  });
  return errors;
}
test("late hydration preserves focus already placed on the language selector", async ({
  page,
}) => {
  let release!: () => void;
  const hydrated = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/assets/entry.client-*.js", async (route) => {
    await hydrated;
    await route.continue();
  });
  await page.goto("/settings", { waitUntil: "commit" });
  const select = page.getByRole("combobox", languageSelect);
  await select.focus();
  release();
  // Logout enables only after hydration and CSRF initialization have completed.
  await expect(
    page.getByRole("button", { name: "Log out", exact: true }),
  ).toBeEnabled();
  await expect(select).toBeFocused();
  await select.selectOption("SIMPLIFIED_CHINESE");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(select).toBeFocused();
});
for (const [locale, language] of [
  ["en-US", "en"],
  ["zh-CN", "zh-CN"],
  ["zh-TW", "zh-CN"],
  ["ja-JP", "en"],
]) {
  test.describe(`browser ${locale}`, () => {
    test.use({ locale });
    test("AUTO resolves identically in SSR and hydration", async ({ page }) => {
      const errors = hydrationErrors(page);
      const response = await page.goto("/settings");
      expect(await response!.text()).toContain(`lang="${language}"`);
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page.getByRole("combobox", languageSelect)).toHaveValue(
        "AUTO",
      );
      await expect(
        page.getByRole("combobox", languageSelect).getByRole("option"),
      ).toHaveCount(3);
      await expect(page.getByRole("banner").getByRole("combobox")).toHaveCount(
        0,
      );
      await expect(
        page.getByRole("link", {
          name: language === "en" ? "Settings" : "设置",
          exact: true,
        }),
      ).toHaveAttribute("aria-current", "page");
      expect(errors).toEqual([]);
    });
  });
}
test.describe("Chinese browser manual override", () => {
  test.use({ locale: "zh-CN" });
  test("manual English survives a new context and AUTO restores detection", async ({
    page,
    context,
    browser,
  }) => {
    await page.goto("/settings");
    const select = page.getByRole("combobox", languageSelect);
    await select.focus();
    await select.selectOption("ENGLISH");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(select).toBeFocused();
    await expect(page).toHaveURL(/\/settings$/);
    await page.reload();
    await expect(select).toHaveValue("ENGLISH");
    const reopened = await browser.newContext({
      baseURL: "http://127.0.0.1:4173",
      locale: "zh-CN",
      storageState: await context.storageState(),
    });
    try {
      const next = await reopened.newPage();
      const response = await next.goto("/settings");
      expect(await response!.text()).toContain('lang="en"');
      await expect(next.getByRole("combobox", languageSelect)).toHaveValue(
        "ENGLISH",
      );
    } finally {
      await reopened.close();
    }
    await select.selectOption("AUTO");
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    expect(
      (await context.cookies()).find((c) => c.name === cookieName)?.value,
    ).toBe("AUTO");
    await page.reload();
    await expect(select).toHaveValue("AUTO");
  });
});
test("manual Chinese overrides English without a reload, and Settings works on mobile in both themes", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  let documents = 0;
  page.on("request", (r) => {
    if (r.resourceType() === "document") documents++;
  });
  await page
    .getByRole("combobox", languageSelect)
    .selectOption("SIMPLIFIED_CHINESE");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  expect(documents).toBe(0);
  await expect(page).toHaveURL(/\/settings$/);
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(
      page.getByRole("combobox", { name: "语言", exact: true }),
    ).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "角色库", exact: true }),
  ).toBeVisible();
  await page.goto("/settings");
  await expect(page.getByRole("combobox", languageSelect)).toHaveValue(
    "SIMPLIFIED_CHINESE",
  );
  await page.getByRole("combobox", languageSelect).selectOption("AUTO");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});
for (const legacy of ["en", "zh-CN"]) {
  test(`legacy ${legacy} LocalStorage migrates once into the cookie`, async ({
    page,
    context,
  }) => {
    await page.addInitScript(
      ([key, value]) => localStorage.setItem(key, value),
      [cookieName, legacy],
    );
    await page.goto("/settings");
    await expect(page.getByRole("combobox", languageSelect)).toHaveValue(
      legacy === "en" ? "ENGLISH" : "SIMPLIFIED_CHINESE",
    );
    await expect(page.locator("html")).toHaveAttribute("lang", legacy);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), cookieName),
    ).toBeNull();
    expect(
      (await context.cookies()).find((c) => c.name === cookieName)?.value,
    ).toBe(legacy === "en" ? "ENGLISH" : "SIMPLIFIED_CHINESE");
  });
}
test("cookie beats stale legacy storage and blocked LocalStorage does not prevent switching", async ({
  page,
  context,
}) => {
  await context.addCookies([
    { name: cookieName, value: "ENGLISH", url: "http://127.0.0.1:4173" },
  ]);
  await page.addInitScript(() => {
    localStorage.setItem("mortis-ai.ui-language", "zh-CN");
    Storage.prototype.getItem = () => {
      throw new Error("blocked");
    };
    Storage.prototype.removeItem = () => {
      throw new Error("blocked");
    };
  });
  const response = await page.goto("/settings");
  expect(await response!.text()).toContain('lang="en"');
  await expect(page.getByRole("combobox", languageSelect)).toHaveValue(
    "ENGLISH",
  );
  await page
    .getByRole("combobox", languageSelect)
    .selectOption("SIMPLIFIED_CHINESE");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
});
test("AUTO follows browser preference order and languagechange without overriding manual selection", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "languages", {
      configurable: true,
      get: () => ["ja-JP", "zh-SG", "en-US"],
    });
  });
  await page.goto("/settings");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await page.getByRole("combobox", languageSelect).selectOption("ENGLISH");
  await page.evaluate(() => window.dispatchEvent(new Event("languagechange")));
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.getByRole("combobox", languageSelect).selectOption("AUTO");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "languages", {
      get: () => ["fr-FR", "en-CA", "zh-CN"],
    });
    window.dispatchEvent(new Event("languagechange"));
  });
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("automatic language updates preserve unsaved character fields and the current URL", async ({
  page,
}) => {
  await page.goto("/characters/new");
  await page.locator('input[name="name"]').fill("Unsaved character / 草稿");
  await page.locator('textarea[name="personality"]').fill("Keep this draft");
  await editorSection(page, "behavior");
  await page
    .getByRole("checkbox", {
      name: "Fictional Internal Monologue",
      exact: true,
    })
    .check();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "languages", { get: () => [] });
    Object.defineProperty(navigator, "language", { get: () => "zh-HK" });
    window.dispatchEvent(new Event("languagechange"));
  });
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(page).toHaveURL(/\/characters\/new$/);
  await expect(page.locator('input[name="name"]')).toHaveValue(
    "Unsaved character / 草稿",
  );
  await expect(page.locator('textarea[name="personality"]')).toHaveValue(
    "Keep this draft",
  );
  await expect(
    page.getByRole("checkbox", { name: "虚构内心独白", exact: true }),
  ).toBeChecked();
});

test("language switches preserve saved messages character identity and snapshot titles across SSR reload", async ({
  page,
}) => {
  const errors = hydrationErrors(page);
  await page.clock.install({ time: new Date("2026-11-12T12:00:00Z") });
  await openGeneric(page);
  const genericContent = "My original message / 保持原文";
  await send(page, genericContent);
  const genericId = new URL(page.url()).searchParams.get("conversation")!;
  await expect(conversation(page, "New chat")).toHaveAttribute(
    "aria-current",
    "true",
  );
  const name = "名前 / 原来的角色 🌙";
  const character = await (
    await page.request.post(`${api}/__seed/api/v1/characters`, {
      data: { name },
    })
  ).json();
  await page.goto(`/characters/${character.id}`);
  await page.getByRole("button", { name: "Start Chat", exact: true }).click();
  await send(page, "Character dialogue / 保留角色原文");
  const snapshot = async () => {
    const chats = await (
      await page.request.get(`${api}/__seed/api/v1/conversations`)
    ).json();
    return Promise.all(
      chats.map(async (chat: { id: string; title: string }) => ({
        chat,
        messages: await (
          await page.request.get(
            `${api}/__seed/api/v1/conversations/${chat.id}/messages`,
          )
        ).json(),
      })),
    );
  };
  const before = await snapshot();
  const characterTitle = before.find((item) => item.chat.id !== genericId)!.chat
    .title;
  await setLanguage(page, "zh-CN");
  await expect(
    page.getByRole("banner").getByText(name, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("article", { name: "你的消息", exact: true }),
  ).toContainText("Character dialogue / 保留角色原文");
  await expect(
    page.getByRole("article", { name: "助手的消息", exact: true }),
  ).toContainText("This is a local demo response");
  await expect(
    page.getByRole("button", { name: characterTitle, exact: true }),
  ).toBeVisible();
  const response = await page.reload();
  expect(await response!.text()).toContain('lang="zh-CN"');
  await expect(
    page.getByRole("link", { name: "新建角色", exact: true }).first(),
  ).toBeEnabled();
  await expect(
    page.getByRole("banner").getByText(name, { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(
    page.getByRole("article", { name: "你的消息", exact: true }),
  ).toContainText(genericContent);
  await expect(
    page.getByRole("article", { name: "助手的消息", exact: true }),
  ).toContainText("This is a local demo response");
  await setLanguage(page, "en");
  await expect(conversation(page, "New chat")).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(
    page.getByRole("article", { name: "Your message", exact: true }),
  ).toContainText(genericContent);
  expect(await snapshot()).toEqual(before);
  expect(
    (
      await (
        await page.request.get(
          `${api}/__seed/api/v1/characters/${character.id}`,
        )
      ).json()
    ).name,
  ).toBe(name);
  expect(errors).toEqual([]);
});
