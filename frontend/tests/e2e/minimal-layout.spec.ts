import { test, expect, navigation } from "./fixtures";
import { readFileSync } from "node:fs";
const api = "http://127.0.0.1:4199/__seed/api/v1";
const portrait = readFileSync("public/mortis.png");
for (const appearance of ["light", "dark"] as const) {
  test(`minimal ${appearance} chat has one shell divider and accessible conversation actions`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: appearance });
    const character = await (
      await page.request.post(`${api}/characters`, {
        data: { name: "Sora", avatar: "moon" },
      })
    ).json();
    await page.request.post(
      `${api}/characters/${character.id}/portraits/DEFAULT`,
      {
        multipart: {
          file: {
            name: "portrait.png",
            mimeType: "image/png",
            buffer: portrait,
          },
        },
      },
    );
    const conversation = await (
      await page.request.post(`${api}/conversations`, {
        data: { title: "A little room to think", characterId: character.id },
      })
    ).json();
    for (const [role, content] of [
      ["USER", "A quiet moment in a busy day.\n忙碌的一天，也想留一点安静。"],
      [
        "ASSISTANT",
        "We can take our time. What would you like to talk about?\n小さな一歩から。",
      ],
    ])
      await page.request.post(
        `${api}/conversations/${conversation.id}/messages`,
        { data: { role, content } },
      );
    await page.goto(`/?conversation=${conversation.id}`);
    if (process.env.LAYOUT_REVIEW)
      await page.screenshot({
        path: `/tmp/layout-${process.env.LAYOUT_REVIEW}-${appearance}.png`,
        animations: "disabled",
      });
    if (process.env.LAYOUT_REVIEW === "before") return;
    const header = page.getByRole("banner");
    expect((await header.boundingBox())!.height).toBeGreaterThanOrEqual(56);
    expect((await header.boundingBox())!.height).toBeLessThanOrEqual(64);
    await expect(
      header.getByRole("region", { name: "Chat character", exact: true }),
    ).toHaveText("Sora");
    await expect(header.getByRole("img")).toHaveAttribute("src", /\/DEFAULT\?/);
    await expect(header.getByText("Messages", { exact: true })).toHaveCount(0);
    const structure = await page.evaluate(() =>
      [
        document.querySelector("#desktop-sidebar"),
        document.querySelector("#desktop-sidebar > div"),
        document.querySelector("header"),
        document.querySelector(
          'nav[aria-label="Main navigation"] > div:last-child',
        ),
        document.querySelector('section[aria-label="Chat character"]'),
      ].map((el) => {
        const s = getComputedStyle(el!);
        return {
          top: s.borderTopWidth,
          bottom: s.borderBottomWidth,
          right: s.borderRightWidth,
        };
      }),
    );
    expect(structure[0].right).toBe("1px");
    for (const edge of structure) {
      expect(edge.top).toBe("0px");
      expect(edge.bottom).toBe("0px");
    }
    await expect(page.locator(".chat-composer")).toHaveCSS(
      "border-top-width",
      "1px",
    );
    await header.locator("summary").focus();
    await page.keyboard.press("Enter");
    const summary = header.getByRole("link", {
      name: "Conversation summary",
      exact: true,
    });
    await expect(summary).toBeVisible();
    await expect(
      header.getByRole("button", { name: "Export JSON", exact: true }),
    ).toBeVisible();
    await summary.click();
    await expect(page).toHaveURL(
      new RegExp(`/conversations/${conversation.id}/summary$`),
    );
    await page.goto(`/?conversation=${conversation.id}`);
    await header.locator("summary").click();
    await header.getByRole("button", { name: "Rename", exact: true }).click();
    const rename = page.getByRole("dialog", {
      name: "Rename conversation",
      exact: true,
    });
    await rename
      .getByRole("textbox", { name: "Conversation title", exact: true })
      .fill("Renamed chat");
    await rename.getByRole("button", { name: "Save", exact: true }).click();
    await expect(rename).not.toBeVisible();
    await expect(
      navigation(page).getByRole("button", {
        name: "Renamed chat",
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Collapse sidebar", exact: true })
      .click();
    await expect(page.locator("#desktop-sidebar")).not.toBeVisible();
    await expect(
      header.getByRole("region", { name: "Chat character", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Expand sidebar", exact: true })
      .click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(
      header.getByRole("region", { name: "Chat character", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("form", { name: "Message composer", exact: true }),
    ).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    await expect(
      navigation(page).getByRole("link", { name: "Settings", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Close navigation", exact: true })
      .click();
    if (process.env.LAYOUT_REVIEW)
      await page.screenshot({
        path: `/tmp/layout-${process.env.LAYOUT_REVIEW}-${appearance}-mobile.png`,
        animations: "disabled",
      });
    await header.locator("summary").click();
    await header.getByRole("button", { name: "Delete", exact: true }).click();
    const remove = page.getByRole("dialog", {
      name: "Delete conversation?",
      exact: true,
    });
    await remove.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(remove).not.toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    await expect(
      page.getByRole("button", { name: "Open navigation", exact: true }),
    ).toBeFocused();
  });
}
