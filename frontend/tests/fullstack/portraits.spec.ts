import { test, expect, api, provider } from "./fixtures";
import { readFileSync } from "node:fs";
const png = readFileSync("../backend/src/test/resources/portraits/static.png");
test("portraits stay outside provider payloads while real upload, mood, SSE and receipt replay work", async ({
  page,
  request,
}) => {
  const c = await (
    await request.post(`${api}/characters`, {
      data: { name: "Portrait fullstack", personality: "Reserved" },
    })
  ).json();
  await page.goto(`/characters/${c.id}/edit`);
  await page.locator('[role="tab"][id$="-tab-appearance"]').click();
  const panel = page.getByRole("region", {
      name: "Character Portraits",
      exact: true,
    }),
    slot = panel.getByRole("region", { name: "Default portrait", exact: true });
  await slot.getByLabel("Choose portrait image").setInputFiles({
    name: "private-user-portrait.png",
    mimeType: "image/png",
    buffer: png,
  });
  await slot
    .getByRole("button", { name: "Upload portrait", exact: true })
    .click();
  await expect(
    panel.getByRole("status").filter({ hasText: /^\d+ portraits? stored$/ }),
  ).toHaveText("1 portrait stored");
  const uploaded = await request.post(
    `${api}/characters/${c.id}/portraits/HAPPY`,
    {
      multipart: {
        file: {
          name: "happy.webp",
          mimeType: "image/webp",
          buffer: readFileSync(
            "../backend/src/test/resources/portraits/static.webp",
          ),
        },
      },
    },
  );
  expect(uploaded.ok()).toBe(true);
  const state = await (
    await request.get(`${api}/characters/${c.id}/state`)
  ).json();
  await request.put(`${api}/characters/${c.id}/state`, {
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
  await request.put(`${api}/characters/${c.id}/portrait-settings`, {
    data: { expressionVariantsEnabled: true },
  });
  const conv = await (
    await request.post(`${api}/conversations`, {
      data: { title: "Portrait chat", characterId: c.id },
    })
  ).json();
  await page.goto(`/?conversation=${conv.id}`);
  await expect(
    page
      .getByRole("region", { name: "Chat character", exact: true })
      .getByRole("img"),
  ).toHaveAttribute("src", /\/DEFAULT\?/);
  const calls = async () => await (await request.get(provider)).json();
  const before = (await calls()).length;
  await page
    .getByRole("textbox", { name: "Your message", exact: true })
    .fill("Hello with portrait");
  const generated = page.waitForRequest(
    (req) =>
      req.url().endsWith("/resources/generate") && req.method() === "POST",
  );
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const receipt = (await generated).postDataJSON();
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(1);
  expect(await calls()).toHaveLength(before + 1);
  const payload = JSON.stringify((await calls()).at(-1));
  expect(payload).toContain("Reserved");
  for (const marker of [
    "private-user-portrait",
    "expressionVariantsEnabled",
    "image/png",
    "storageKey",
    "/portraits/",
  ])
    expect(payload).not.toContain(marker);
  const replay = await request.post(
    `${api}/conversations/${conv.id}/generate`,
    { data: { requestId: receipt.requestId, content: receipt.content } },
  );
  expect(await replay.text()).toContain("event:completed");
  expect(await calls()).toHaveLength(before + 1);
  await page.reload();
  await expect(page.getByRole("log").getByRole("img")).toHaveAttribute(
    "src",
    /\/HAPPY\?/,
  );
  const image = await request.get(
    `${api}/characters/${c.id}/portraits/DEFAULT`,
  );
  expect(image.headers()["content-type"]).toContain("image/png");
  expect(image.headers()["x-content-type-options"]).toBe("nosniff");
  const relay = await request.get(`/resources/portraits/${c.id}/DEFAULT`);
  expect(relay.status()).toBe(200);
  expect(relay.headers()["content-type"]).toContain("image/png");
  expect(relay.headers()["cache-control"]).toContain("private");
  expect(await relay.body()).toEqual(await image.body());
  await request.delete(`${api}/characters/${c.id}/portraits/HAPPY`);
  await page.reload();
  await expect(
    page
      .getByRole("region", { name: "Chat character", exact: true })
      .getByRole("img"),
  ).toHaveAttribute("src", /\/DEFAULT\?/);
});
