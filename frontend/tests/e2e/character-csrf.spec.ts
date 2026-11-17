import { test, expect, setLanguage } from "./fixtures";

test("character Save waits for CSRF and never submits during initialization", async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requested!: () => void;
  const pending = new Promise<void>((resolve) => {
    requested = resolve;
  });
  let mutations = 0;
  await page.route("**/auth/csrf", async (route) => {
    requested();
    await gate;
    await route.continue();
  });
  page.on("request", (request) => {
    if (request.url().endsWith("/resources/mutations")) mutations++;
  });
  try {
    await page.goto("/characters/new");
    await pending;
    await expect(page.getByText("Preparing secure controls…")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Save", exact: true }),
    ).toBeDisabled();
    expect(mutations).toBe(0);
  } finally {
    release();
  }
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("textbox", { name: /Character Name/ })
    .fill("Ready companion");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Ready companion", exact: true }),
  ).toBeVisible();
  expect(mutations).toBe(1);
});

for (const language of ["en", "zh-CN"])
  test(`CSRF initialization failure keeps Save disabled with localized feedback: ${language}`, async ({
    page,
  }) => {
    await setLanguage(page, language as "en" | "zh-CN");
    await page.route("**/auth/csrf", (route) =>
      route.fulfill({ status: 503, json: { code: "backend_unavailable" } }),
    );
    await page.goto("/characters/new");
    await expect(
      page.getByRole("button", { name: /^(Save|保存)$/, exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", {
        name:
          language === "en"
            ? "Reload to restore secure controls"
            : "重新加载以恢复安全操作",
      }),
    ).toBeVisible();
    await expect(page.getByRole("alert").first()).toBeVisible();
  });

test("router mutation forms also wait for CSRF initialization", async ({
  page,
}) => {
  const { token } = await (await page.request.get("/auth/csrf")).json();
  const created = await page.request.post("/resources/mutations", {
    headers: { "X-CSRF-TOKEN": token },
    data: {
      operation: "character.create",
      input: {
        name: "Router readiness",
        description: "",
        personality: "",
        systemPrompt: "",
        avatar: null,
      },
    },
  });
  const { value } = await created.json();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/auth/csrf", async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto(`/characters/${value.id}/memories`);
    await expect(page.getByText("Preparing secure controls…")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Add memory", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByLabel("Memory content", { exact: true }),
    ).toBeDisabled();
  } finally {
    release();
  }
  await expect(
    page.getByRole("button", { name: "Add memory", exact: true }),
  ).toBeEnabled();
});
