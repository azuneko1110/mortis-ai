import type { Page } from "@playwright/test";
import { deflateSync, crc32 } from "node:zlib";
import { expect, test } from "./fixtures";

function png(width: number, height: number) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const frame = Buffer.alloc(8);
    frame.writeUInt32BE(data.length, 0);
    frame.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.alloc((width + 1) * height, 150))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const file = (name: string, width = 600, height = 900) => ({
  name,
  mimeType: "image/png",
  buffer: png(width, height),
});
const thumbnails = (page: Page) => page.locator("[data-gallery-image]");
const viewer = (page: Page) =>
  page.getByRole("dialog", { name: "Image viewer", exact: true });
const button = (page: Page, name: string) =>
  viewer(page).getByRole("button", { name, exact: true });

async function openGallery(page: Page, files: ReturnType<typeof file>[]) {
  await page.goto("/gallery");
  await expect(page.getByRole("heading", { name: "Gallery" })).toBeVisible();
  if (files.length === 0) return;
  await page.getByTestId("gallery-input").setInputFiles(files);
  await expect(thumbnails(page)).toHaveCount(files.length);
}

test("uploads appear newest first and invalid files are named", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Gallery", exact: true }).click();
  await expect(page.getByText("No images yet")).toBeVisible();
  await page
    .getByTestId("gallery-input")
    .setInputFiles([
      file("a.png"),
      { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") },
      file("b.png", 900, 600),
    ]);
  await expect(thumbnails(page)).toHaveCount(2);
  await expect(page.getByText("2 images", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("notes.txt");
  const newest = page.getByRole("link", { name: "Open image 1", exact: true });
  const box = (await newest.boundingBox())!;
  expect(box.width / box.height).toBeCloseTo(1.5, 1);
});

test("the viewer steps through images and browser history", async ({
  page,
}) => {
  await openGallery(page, [file("a.png"), file("b.png"), file("c.png")]);
  await thumbnails(page).first().click();
  await expect(viewer(page)).toContainText("1 / 3");
  await expect(page).toHaveURL(/\/gallery\?image=/);
  await expect(button(page, "Previous image")).toHaveCount(0);
  await button(page, "Next image").click();
  await expect(viewer(page)).toContainText("2 / 3");
  await page.keyboard.press("ArrowRight");
  await expect(viewer(page)).toContainText("3 / 3");
  await page.reload();
  await expect(viewer(page)).toContainText("3 / 3");
  await page.goBack();
  await expect(viewer(page)).toHaveCount(0);
  await expect(page).toHaveURL("/gallery");

  await thumbnails(page).first().click();
  // Keys pressed before the viewer opens belong to the page behind it.
  await expect(viewer(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
  await expect(page).toHaveURL("/gallery");
});

test("closing twice in a row stays in the gallery", async ({ page }) => {
  await page.goto("/characters");
  await page.getByRole("link", { name: "Gallery", exact: true }).click();
  await page.getByTestId("gallery-input").setInputFiles([file("a.png")]);
  await expect(thumbnails(page)).toHaveCount(1);
  await thumbnails(page).first().click();
  await expect(viewer(page)).toBeVisible();
  // Both clicks land before the history step completes.
  await button(page, "Close viewer").evaluate((element: HTMLElement) => {
    element.click();
    element.click();
  });
  await expect(viewer(page)).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  await expect(page).toHaveURL("/gallery");

  await page.goForward();
  await expect(viewer(page)).toBeVisible();
  await button(page, "Close viewer").click();
  await expect(viewer(page)).toHaveCount(0);
  await expect(page).toHaveURL("/gallery");
});

test("large images fit the window and open at actual size", async ({
  page,
}) => {
  await openGallery(page, [file("large.png", 3000, 2000)]);
  await thumbnails(page).first().click();
  const picture = viewer(page).getByRole("img", { name: "Full-size image" });
  const viewport = page.viewportSize()!;
  const width = async () => (await picture.boundingBox())!.width;
  expect(await width()).toBeLessThanOrEqual(viewport.width);
  await button(page, "Show at actual size").click();
  expect(await width()).toBe(3000);
  await button(page, "Fit to window").click();
  expect(await width()).toBeLessThanOrEqual(viewport.width);
});

test("deleting asks first, then moves to the neighbouring image", async ({
  page,
}) => {
  await openGallery(page, [file("a.png"), file("b.png")]);
  await thumbnails(page).first().click();
  await button(page, "Delete image").click();
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Tab");
    await expect(
      viewer(page).locator(".gallery-control:focus, .gallery-stage :focus"),
    ).toHaveCount(0);
  }
  await page.keyboard.press("Escape");
  await expect(viewer(page).getByRole("alertdialog")).toHaveCount(0);
  await expect(viewer(page)).toContainText("1 / 2");
  for (const remaining of [1, 0]) {
    await button(page, "Delete image").click();
    await viewer(page)
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete image", exact: true })
      .click();
    await expect(viewer(page).getByRole("alertdialog")).toHaveCount(0);
    await expect(thumbnails(page)).toHaveCount(remaining);
  }
  await expect(viewer(page)).toHaveCount(0);
  await expect(page.getByText("No images yet")).toBeVisible();
});

test("further pages load while scrolling and survive a refocus", async ({
  page,
}) => {
  await openGallery(page, []);
  const tiny = png(60, 90);
  await page.getByTestId("gallery-input").setInputFiles(
    Array.from({ length: 55 }, (_, i) => ({
      ...file(`${i}.png`),
      buffer: tiny,
    })),
  );
  await expect(thumbnails(page)).toHaveCount(55);
  await page.reload();
  await expect(thumbnails(page).first()).toBeVisible();
  await thumbnails(page).last().scrollIntoViewIfNeeded();
  await expect(thumbnails(page)).toHaveCount(55);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForLoadState("networkidle");
  await expect(thumbnails(page)).toHaveCount(55);
});

test("phones show two columns without horizontal scrolling", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openGallery(page, [file("a.png"), file("b.png"), file("c.png")]);
  await expect(page.getByTestId("gallery-grid").locator("> div")).toHaveCount(
    2,
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("visitors browse the gallery without an account", async ({
  page,
  browser,
}) => {
  await openGallery(page, [file("a.png"), file("b.png")]);
  await expect(page.getByText("Everyone can see these images")).toBeVisible();
  const context = await browser.newContext({ locale: "en-US" });
  try {
    const visitor = await context.newPage();
    await visitor.goto(new URL("/login", page.url()).href);
    await visitor
      .getByRole("link", { name: "Browse the gallery without signing in" })
      .click();
    await expect(thumbnails(visitor)).toHaveCount(2);
    await expect(visitor.getByRole("button", { name: "Upload" })).toHaveCount(
      0,
    );
    await expect(visitor.getByTestId("gallery-input")).toHaveCount(0);
    await expect(visitor.getByRole("navigation")).toHaveCount(0);
    await thumbnails(visitor).first().click();
    await expect(viewer(visitor)).toContainText("1 / 2");
    const picture = viewer(visitor).getByRole("img");
    await expect
      .poll(() =>
        picture.evaluate((element: HTMLImageElement) => element.naturalWidth),
      )
      .toBe(600);
    await expect(button(visitor, "Delete image")).toHaveCount(0);
    await button(visitor, "Close viewer").click();
    await visitor.getByRole("link", { name: "Sign in", exact: true }).click();
    await expect(visitor).toHaveURL(/\/login\?returnTo=%2Fgallery$/);
    await visitor.goto(new URL("/characters", page.url()).href);
    await expect(visitor).toHaveURL(/\/login\?returnTo=%2Fcharacters$/);
  } finally {
    await context.close();
  }
});
