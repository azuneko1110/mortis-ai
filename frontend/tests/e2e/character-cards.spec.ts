import { test, expect, navigation } from "./fixtures";
import { readFileSync } from "node:fs";
const api = "http://127.0.0.1:4199/__seed/api/v1";
const png = readFileSync("../backend/src/test/resources/portraits/static.png");
for (const appearance of ["light", "dark"] as const) {
  test(`compact ${appearance} character cards use DEFAULT portraits and keep separate details/chat actions`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: appearance });
    const name = "月".repeat(80),
      description = "A long original description / 完整的人物介绍。 "
        .repeat(12)
        .slice(0, 500);
    const character = await (
      await page.request.post(`${api}/characters`, {
        data: {
          name,
          description,
          avatar: "moon",
          personality: "PRIVATE_PERSONALITY",
          systemPrompt: "PRIVATE_SYSTEM_PROMPT",
        },
      })
    ).json();
    const fallback = await (
      await page.request.post(`${api}/characters`, {
        data: { name: "Variant only", avatar: "leaf" },
      })
    ).json();
    for (const [id, slots] of [
      [character.id, ["DEFAULT", "HAPPY"]],
      [fallback.id, ["HAPPY"]],
    ] as [string, string[]][]) {
      for (const slot of slots)
        await page.request.post(`${api}/characters/${id}/portraits/${slot}`, {
          multipart: {
            file: { name: "portrait.png", mimeType: "image/png", buffer: png },
          },
        });
      await page.request.put(`${api}/characters/${id}/portrait-settings`, {
        data: { expressionVariantsEnabled: true },
      });
    }
    const imageRequests: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/resources/portraits/"))
        imageRequests.push(r.url());
    });
    await page.goto("/characters");
    await expect(
      navigation(page).getByRole("link", {
        name: "Import browser data",
        exact: true,
      }),
    ).toHaveCount(0);
    const card = page
      .getByRole("main")
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { name, exact: true }) });
    const image = card.getByRole("img", {
      name: `Portrait of ${name}`,
      exact: true,
    });
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute(
      "src",
      new RegExp(`/${character.id}/DEFAULT$`),
    );
    await expect
      .poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
    const bounds = await image.locator("..").boundingBox();
    expect(bounds!.width).toBe(80);
    expect(bounds!.height).toBe(80);
    expect(await image.evaluate((el) => getComputedStyle(el).objectFit)).toBe(
      "cover",
    );
    const preview = card.locator("p");
    expect(
      await preview.evaluate((el) => getComputedStyle(el).webkitLineClamp),
    ).toBe("3");
    expect((await preview.boundingBox())!.height).toBeLessThanOrEqual(72);
    await expect(card).not.toContainText(
      /PRIVATE_PERSONALITY|PRIVATE_SYSTEM_PROMPT/,
    );
    const missing = page
      .getByRole("main")
      .getByRole("listitem")
      .filter({
        has: page.getByRole("heading", { name: "Variant only", exact: true }),
      });
    await missing.scrollIntoViewIfNeeded();
    await expect(missing.getByRole("img")).toHaveCount(0);
    await expect(missing.locator("p")).toHaveCount(0);
    expect(imageRequests.some((url) => url.includes("/HAPPY"))).toBe(false);
    for (const width of [1280, 768, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await card.scrollIntoViewIfNeeded();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      expect((await card.boundingBox())!.width).toBeLessThanOrEqual(width);
    }
    if (process.env.CARD_REVIEW)
      await page.screenshot({
        path: `/tmp/mortis-cards-${appearance}.png`,
        animations: "disabled",
      });
    await page.setViewportSize({ width: 1280, height: 800 });
    if (process.env.CARD_REVIEW)
      await page.screenshot({
        path: `/tmp/mortis-cards-${appearance}-desktop.png`,
        animations: "disabled",
      });
    const link = card.getByRole("link", { name, exact: true });
    await link.focus();
    await expect(link).toBeFocused();
    expect(
      await link.evaluate((el) => getComputedStyle(el).outlineStyle),
    ).not.toBe("none");
    await link.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/characters/${character.id}$`));
    expect(
      (
        await (
          await page.request.get(`${api}/characters/${character.id}`)
        ).json()
      ).description,
    ).toBe(character.description);
    await page.goto("/characters");
    await card.getByRole("button", { name: "Start Chat", exact: true }).click();
    await expect(page).toHaveURL(/\/\?conversation=/);
    await expect(
      page.getByRole("region", { name: "Chat character", exact: true }),
    ).toContainText(name);
  });
}
test("missing DEFAULT image falls back without breaking the card or the legacy page", async ({
  page,
}) => {
  const c = await (
    await page.request.post(`${api}/characters`, {
      data: { name: "Missing file", avatar: "flower" },
    })
  ).json();
  await page.request.post(`${api}/characters/${c.id}/portraits/DEFAULT`, {
    multipart: {
      file: { name: "portrait.png", mimeType: "image/png", buffer: png },
    },
  });
  await page.route(`**/resources/portraits/${c.id}/DEFAULT`, (route) =>
    route.fulfill({ status: 404, body: "" }),
  );
  await page.goto("/characters");
  const card = page.getByRole("main").getByRole("listitem");
  await expect(card.getByRole("img")).toHaveCount(0);
  await expect(
    card.getByRole("button", { name: "Start Chat", exact: true }),
  ).toBeEnabled();
  await page.goto("/import");
  await expect(
    page.getByRole("button", { name: "Preview browser data", exact: true }),
  ).toBeVisible();
});
