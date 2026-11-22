import { editorSection } from "./fixtures";
import { test, expect, send, setLanguage } from "./fixtures";
import { readFileSync } from "node:fs";
const api = "http://127.0.0.1:4199";
const png = readFileSync("../backend/src/test/resources/portraits/static.png");
async function character(page: import("@playwright/test").Page) {
  const c = await (
    await page.request.post(`${api}/__seed/api/v1/characters`, {
      data: { name: "Portrait companion", avatar: "moon" },
    })
  ).json();
  await page.goto(`/characters/${c.id}/edit`);
  await editorSection(page, "appearance");
  return c;
}
const pick = (
  slot: import("@playwright/test").Locator,
  name: string,
  buffer = png,
  mimeType = "image/png",
) =>
  slot.locator('input[type="file"]').setInputFiles({ name, mimeType, buffer });
const stored = async (page: import("@playwright/test").Page, id: string) =>
  (
    await (
      await page.request.get(`${api}/__seed/api/v1/characters/${id}/portraits`)
    ).json()
  ).portraits;

test("saved portrait, local replacements, discard and Chinese removal on mobile", async ({
  page,
}) => {
  const c = await character(page);
  const original = await (
    await page.request.post(
      `${api}/__seed/api/v1/characters/${c.id}/portraits/DEFAULT`,
      {
        multipart: {
          file: { name: "saved.png", mimeType: "image/png", buffer: png },
        },
      },
    )
  ).json();
  // A missing library image must fall back without disabling character actions.
  const imagePath = `**/resources/portraits/${c.id}/DEFAULT?variant=avatar`;
  await page.route(imagePath, (route) =>
    route.fulfill({ status: 404, body: "" }),
  );
  const rejectedImage = page.waitForResponse(
    (response) =>
      response
        .url()
        .endsWith(`/resources/portraits/${c.id}/DEFAULT?variant=avatar`) &&
      response.status() === 404,
  );
  try {
    await page.goto("/characters");
    await rejectedImage;
    const card = page.getByRole("main").getByRole("listitem");
    await expect(card.getByRole("img")).toHaveCount(0);
    await expect(
      card.getByRole("button", { name: "Start Chat", exact: true }),
    ).toBeEnabled();
  } finally {
    await page.unroute(imagePath);
  }
  const conv = await (
    await page.request.post(`${api}/__seed/api/v1/conversations`, {
      data: { title: "Portrait", characterId: c.id },
    })
  ).json();
  await page.goto(`/characters/${c.id}/edit`);
  await editorSection(page, "appearance");
  await page.setViewportSize({ width: 320, height: 650 });
  const slot = page.getByRole("region", {
    name: "Default portrait",
    exact: true,
  });
  const save = page.getByRole("button", { name: "Save", exact: true });
  const cancel = page.getByRole("link", { name: "Cancel", exact: true });
  const preview = slot.getByRole("img");
  await expect(preview).toHaveAttribute("src", new RegExp(original.id));
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/resources/"))
      writes.push(r.url());
  });
  await pick(slot, "first.png");
  const unsaved = slot.getByRole("img", {
    name: "Unsaved default portrait preview",
  });
  await expect(unsaved).toHaveAttribute("src", /^blob:/);
  const first = await unsaved.evaluate(async (element) => {
    const image = element as HTMLImageElement;
    await image.decode();
    return image.src;
  });
  await pick(slot, "second.png");
  await expect(preview).toHaveAttribute("src", /^blob:/);
  await expect(preview).not.toHaveAttribute("src", first);
  expect(
    await page.evaluate(async (oldUrl) => {
      const image = new Image();
      image.src = oldUrl;
      return image.decode().then(
        () => "available",
        () => "revoked",
      );
    }, first),
  ).toBe("revoked");
  await expect(save).toBeEnabled();
  await expect(save).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await slot
    .getByRole("button", { name: "Remove portrait", exact: true })
    .click();
  await expect(slot.getByText("No default portrait.")).toBeVisible();
  await expect(
    page.getByText("Unsaved character changes", { exact: true }),
  ).toBeVisible();
  await Promise.all([
    new Promise<void>((resolve, reject) =>
      page.once("dialog", (d) => d.dismiss().then(resolve, reject)),
    ),
    cancel.click(),
  ]);
  await expect(slot.getByText("No default portrait.")).toBeVisible();
  await Promise.all([
    new Promise<void>((resolve, reject) =>
      page.once("dialog", (d) => d.accept().then(resolve, reject)),
    ),
    cancel.click(),
  ]);
  await expect(
    page.getByRole("img", { name: "Portrait of Portrait companion" }),
  ).toHaveAttribute("src", new RegExp(original.id));
  expect(writes).toEqual([]);
  await page.goto(`/characters/${c.id}/edit`);
  await editorSection(page, "appearance");
  await expect(preview).toHaveAttribute("src", new RegExp(original.id));
  await pick(slot, "replacement.png");
  // While Detail loads, the editor should display the acknowledged version.
  let openDetail!: () => void;
  const detailGate = new Promise<void>((resolve) => {
    openDetail = resolve;
  });
  await page.route(
    `**/characters/${c.id}.data*`,
    async (route) => {
      await detailGate;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await save.click();
    await expect(preview).toHaveAttribute("src", /DEFAULT\?v=/);
    await expect(preview).not.toHaveAttribute("src", new RegExp(original.id));
  } finally {
    openDetail();
  }
  await expect(page).toHaveURL(new RegExp(`/characters/${c.id}$`));
  const [replacement] = await stored(page, c.id);
  expect(replacement.originalFilename).toBe("replacement.png");
  expect(replacement.id).not.toBe(original.id);
  expect(writes).toHaveLength(1);
  await page.goto(`/?conversation=${conv.id}`);
  await expect(
    page.getByRole("region", { name: "Chat character" }).getByRole("img"),
  ).toHaveAttribute("src", new RegExp(replacement.id));
  await setLanguage(page, "zh-CN");
  await page.goto(`/characters/${c.id}/edit`);
  await editorSection(page, "appearance");
  const chinese = page.getByRole("region", { name: "默认立绘", exact: true });
  await expect(chinese.getByText(/点击「保存」生效/)).toBeVisible();
  await chinese
    .getByRole("button", { name: "移除立绘", exact: true })
    .press("Enter");
  await expect(chinese.getByText("暂无默认立绘。")).toBeVisible();
  expect((await stored(page, c.id))[0].id).toBe(replacement.id);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/characters/${c.id}$`));
  expect(await stored(page, c.id)).toEqual([]);
});
test("optional variants persist while disabled and current mood chooses the small chat avatar", async ({
  page,
}) => {
  const c = await character(page);
  const panel = page.getByRole("region", {
    name: "Character Portraits",
    exact: true,
  });
  for (const slot of ["DEFAULT", "HAPPY"]) {
    const result = await page.request.post(
      `${api}/__seed/api/v1/characters/${c.id}/portraits/${slot}`,
      {
        multipart: {
          file: { name: "portrait.png", mimeType: "image/png", buffer: png },
        },
      },
    );
    expect(result.ok()).toBe(true);
  }
  await page.reload();
  await editorSection(page, "appearance");
  await panel
    .getByRole("checkbox", { name: "Enable Expression Variants" })
    .check();
  await expect(
    panel.getByRole("region", { name: "Happy", exact: true }),
  ).toBeVisible();
  await panel
    .getByRole("checkbox", { name: "Enable Expression Variants" })
    .uncheck();
  await expect(
    panel.getByRole("region", { name: "Happy", exact: true }),
  ).toHaveCount(0);
  expect(
    (
      await (
        await page.request.get(
          `${api}/__seed/api/v1/characters/${c.id}/portraits`,
        )
      ).json()
    ).portraits,
  ).toHaveLength(2);
  const state = await (
    await page.request.get(`${api}/__seed/api/v1/characters/${c.id}/state`)
  ).json();
  await page.request.put(`${api}/__seed/api/v1/characters/${c.id}/state`, {
    data: {
      familiarity: 0,
      trust: 0,
      stage: "STRANGER",
      mood: "HAPPY",
      intensity: 20,
      mode: "MANUAL",
      relationshipVersion: state.relationship.version,
      emotionVersion: state.emotion.version,
      settingsVersion: state.settings.version,
    },
  });
  await page.request.put(
    `${api}/__seed/api/v1/characters/${c.id}/portrait-settings`,
    {
      data: { expressionVariantsEnabled: true },
    },
  );
  const conv = await (
    await page.request.post(`${api}/__seed/api/v1/conversations`, {
      data: { title: "Portrait chat", characterId: c.id },
    })
  ).json();
  const header = page.getByRole("region", {
    name: "Chat character",
    exact: true,
  });
  // Keep the visible avatar pending through hydration and verify its reserved layout.
  const image = header.getByRole("img", {
    name: "Portrait of Portrait companion",
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    /\/resources\/portraits\/[^/]+\/DEFAULT\?.*variant=avatar/,
    async (route) => {
      await gate;
      await route.continue();
    },
    { times: 1 },
  );
  let pendingSize;
  try {
    await page.goto(`/?conversation=${conv.id}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(image).toBeVisible();
    expect(await image.evaluate((img: HTMLImageElement) => img.complete)).toBe(
      false,
    );
    pendingSize = await image.evaluate((img) => [
      img.clientWidth,
      img.clientHeight,
    ]);
  } finally {
    release();
  }
  await image.evaluate((img: HTMLImageElement) => img.decode());
  expect(
    await image.evaluate((img) => [img.clientWidth, img.clientHeight]),
  ).toEqual(pendingSize);
  await expect(image).toHaveAttribute("src", /\/DEFAULT\?/);
  await send(page, "Hello");
  await expect(page.getByRole("log").getByRole("img")).toHaveAttribute(
    "src",
    /\/HAPPY\?/,
  );
  await page.route(/\/resources\/portraits\/[^/]+\/HAPPY\?/, (route) =>
    route.fulfill({ status: 404, body: "" }),
  );
  await page.reload();
  await expect(header.getByRole("img")).toHaveAttribute("src", /\/DEFAULT\?/);
  await expect(page.getByRole("log").getByRole("img")).toHaveAttribute(
    "src",
    /\/DEFAULT\?/,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
test("chat navigation reuses the avatar revision and revalidation respects the current account", async ({
  page,
}) => {
  const c = await character(page);
  await page.request.post(
    `${api}/__seed/api/v1/characters/${c.id}/portraits/DEFAULT`,
    {
      multipart: {
        file: { name: "synthetic.png", mimeType: "image/png", buffer: png },
      },
    },
  );
  const ids = [];
  for (const title of ["First", "Second"]) {
    const response = await page.request.post(
      `${api}/__seed/api/v1/conversations`,
      {
        data: { title, characterId: c.id },
      },
    );
    ids.push((await response.json()).id);
  }
  const header = page
    .getByRole("region", { name: "Chat character" })
    .getByRole("img");
  await page.goto(`/?conversation=${ids[0]}`);
  await expect(header).toHaveAttribute("fetchpriority", "high");
  await expect(header).toHaveAttribute("loading", "eager");
  await expect(header).toHaveAttribute("src", /variant=avatar$/);
  const src = (await header.getAttribute("src"))!;
  await page.getByRole("button", { name: "Second", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(ids[1]));
  await expect(header).toHaveAttribute("src", src);
  await header.evaluate((img: HTMLImageElement) => img.decode());

  const replacement = await page.request.post(
    `${api}/__seed/api/v1/characters/${c.id}/portraits/DEFAULT`,
    {
      multipart: {
        file: { name: "replacement.png", mimeType: "image/png", buffer: png },
      },
    },
  );
  expect(replacement.ok()).toBe(true);
  await send(page, "Hello");
  await expect(header).toHaveAttribute(
    "src",
    new RegExp((await replacement.json()).id),
  );
  const currentSrc = (await header.getAttribute("src"))!;
  const messageAvatar = page.getByRole("log").getByRole("img");
  await expect(messageAvatar).toHaveAttribute("src", currentSrc);
  await expect(messageAvatar).toHaveAttribute("loading", "lazy");
  await header.evaluate((img: HTMLImageElement) => img.decode());
  const image = await page.request.get(currentSrc);
  expect(image.headers()["cache-control"]).toContain("private");
  expect(image.headers()["cache-control"]).toContain("no-cache");
  const headers = { "If-None-Match": image.headers().etag };
  expect((await page.request.get(currentSrc, { headers })).status()).toBe(304);

  async function csrf() {
    const response = await page.request.get("/auth/csrf");
    return { "X-CSRF-TOKEN": (await response.json()).token };
  }
  expect(
    (await page.request.post("/auth/logout", { headers: await csrf() })).ok(),
  ).toBe(true);
  await page.goto("/login");
  async function browserStatus() {
    return page.evaluate(
      async ({ src, headers }) => (await fetch(src, { headers })).status,
      { src: currentSrc, headers },
    );
  }
  expect(await browserStatus()).toBe(401);
  expect(
    (
      await page.request.post("/auth/login", {
        headers: await csrf(),
        data: { email: "friend@example.test", password: "fixture-password" },
      })
    ).ok(),
  ).toBe(true);
  expect(await browserStatus()).toBe(404);
});

test("invalid files, field failures and partial saves keep the draft retryable", async ({
  page,
}) => {
  const c = await character(page);
  const slot = page.getByRole("region", {
    name: "Default portrait",
    exact: true,
  });
  const save = page.getByRole("button", { name: "Save", exact: true });
  await pick(slot, "empty.png", Buffer.alloc(0));
  await expect(slot.getByRole("alert")).toContainText("nonempty");
  await pick(slot, "vector.svg", Buffer.from("<svg/>"), "image/svg+xml");
  await expect(slot.getByRole("alert")).toBeVisible();
  await expect(slot.getByRole("img")).toHaveCount(0);
  await pick(slot, "draft.png");
  await slot
    .getByRole("button", { name: "Remove portrait", exact: true })
    .click();
  await expect(
    page.getByText("No unsaved character changes", { exact: true }),
  ).toBeVisible();
  await pick(slot, "draft.png");
  await editorSection(page, "basic");
  await page
    .getByRole("textbox", { name: /Character Name/ })
    .fill("Saved fields");
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/resources/"))
      writes.push(new URL(r.url()).pathname);
  });
  await page.request.post(`${api}/__fault`, {
    data: { method: "PUT", path: `/characters/${c.id}`, status: 503 },
  });
  await save.click();
  await expect(page.getByRole("alert")).toContainText("backend is unavailable");
  expect(writes).toEqual(["/resources/mutations"]);
  await editorSection(page, "appearance");
  await expect(slot.getByRole("img")).toHaveAttribute("src", /^blob:/);
  await page.request.post(`${api}/__fault`, {
    data: { method: "POST", path: "/DEFAULT", status: 503 },
  });
  await save.click();
  await expect(page.getByText(/Character fields were saved/)).toBeVisible();
  await expect(slot.getByRole("img")).toHaveAttribute("src", /^blob:/);
  expect(
    (
      await (
        await page.request.get(`${api}/__seed/api/v1/characters/${c.id}`)
      ).json()
    ).name,
  ).toBe("Saved fields");
  expect(await stored(page, c.id)).toEqual([]);
  const portraitPath = `/resources/portraits/${c.id}/DEFAULT`;
  expect(writes).toEqual([
    "/resources/mutations",
    "/resources/mutations",
    portraitPath,
  ]);
  await page.request.post(`${api}/__fault`, {
    data: { method: "POST", path: "/DEFAULT", delay: 400 },
  });
  await save.dblclick();
  await expect(page).toHaveURL(new RegExp(`/characters/${c.id}$`));
  expect((await stored(page, c.id))[0].originalFilename).toBe("draft.png");
  expect(writes.slice(3)).toEqual([portraitPath]);
});

test("removal can be retried after the server committed and the response was lost", async ({
  page,
}) => {
  const c = await character(page);
  await page.request.post(
    `${api}/__seed/api/v1/characters/${c.id}/portraits/DEFAULT`,
    {
      multipart: {
        file: { name: "saved.png", mimeType: "image/png", buffer: png },
      },
    },
  );
  await page.reload();
  await editorSection(page, "appearance");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  await page
    .getByRole("button", { name: "Remove portrait", exact: true })
    .click();
  await page.route(
    `**/resources/portraits/${c.id}/DEFAULT`,
    async (route) => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort("failed");
    },
    { times: 1 },
  );
  await save.click();
  await expect(
    page.getByText(/Could not confirm the default portrait change/),
  ).toBeVisible();
  await expect(
    page.getByText("Unsaved character changes", { exact: true }),
  ).toBeVisible();
  expect(await stored(page, c.id)).toEqual([]);
  await save.click();
  await expect(page).toHaveURL(new RegExp(`/characters/${c.id}$`));
  await expect(
    page.getByRole("heading", { name: "Portrait companion", exact: true }),
  ).toBeVisible();
});
