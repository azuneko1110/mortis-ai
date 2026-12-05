import {
  chatTest as test,
  expect,
  input,
  userMessages,
  assistantMessages,
  finishReply,
} from "./fixtures";
import { readFileSync } from "node:fs";

const png = readFileSync("../backend/src/test/resources/portraits/static.png");
const picker = (page: import("@playwright/test").Page) =>
  page.getByTestId("chat-image-input");
const attached = (page: import("@playwright/test").Page) =>
  page.getByRole("list", { name: "Attached images", exact: true });

test("an image-only message uploads, shows in the transcript and survives reload", async ({
  page,
}) => {
  const send = page.getByRole("button", { name: "Send message", exact: true });
  await expect(send).toBeDisabled();
  await picker(page).setInputFiles({
    name: "cat.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect(attached(page).getByRole("listitem")).toHaveCount(1);
  await expect(page.getByLabel("Uploading image…")).toHaveCount(0);
  await expect(send).toBeEnabled();
  await send.click();

  const sent = userMessages(page).last();
  const thumbnail = sent.getByRole("img", {
    name: "Image 1 you sent",
    exact: true,
  });
  await expect(thumbnail).toBeVisible();
  await expect
    .poll(() => thumbnail.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect(attached(page)).toHaveCount(0);
  await finishReply(page);
  await expect(assistantMessages(page)).toHaveCount(1);

  await page.reload();
  await expect(
    userMessages(page)
      .last()
      .getByRole("link", { name: "Open image 1 at full size", exact: true }),
  ).toHaveAttribute("href", /\/resources\/conversations\/.+\/images\/.+/);
});

test("text and images send together; removed and invalid files are not sent", async ({
  page,
}) => {
  await picker(page).setInputFiles([
    { name: "a.png", mimeType: "image/png", buffer: png },
    { name: "b.png", mimeType: "image/png", buffer: png },
  ]);
  await expect(attached(page).getByRole("listitem")).toHaveCount(2);
  await page
    .getByRole("button", { name: "Remove image 2", exact: true })
    .click();
  await expect(attached(page).getByRole("listitem")).toHaveCount(1);

  await picker(page).setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(page.getByRole("alert")).toHaveText(
    "Choose a PNG, JPEG or WebP image.",
  );
  await expect(attached(page).getByRole("listitem")).toHaveCount(1);

  await input(page).fill("What do you think?");
  await input(page).press("Enter");
  const sent = userMessages(page).last();
  await expect(sent).toContainText("What do you think?");
  await expect(sent.getByRole("img")).toHaveCount(1);
  await finishReply(page);
});
