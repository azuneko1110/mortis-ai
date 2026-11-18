import { editorSection } from "./fixtures";
import { test, expect, navigation, actions, setLanguage } from "./fixtures";
import type { Page } from "@playwright/test";
const api = "http://127.0.0.1:4199/__seed/api/v1";
const capture = process.env.THEME_REVIEW_PHASE;

for (const colorScheme of ["light", "dark"] as const) {
  test(`mini design system contrast in ${colorScheme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    const colors = await page.evaluate(() => {
      const probe = document.createElement("span");
      document.body.append(probe);
      const values = Object.fromEntries(
        [
          "brand-primary",
          "brand-hover",
          "brand-active",
          "brand-soft",
          "brand-disabled",
          "on-brand",
          "on-brand-disabled",
          "text-secondary",
          "card",
          "page",
          "field-placeholder",
        ].map((name) => {
          probe.style.color = `var(--color-${name})`;
          const rgb = getComputedStyle(probe).color.match(/\d+/g)!.slice(0, 3);
          return [
            name,
            "#" +
              rgb.map((v) => Number(v).toString(16).padStart(2, "0")).join(""),
          ];
        }),
      );
      probe.remove();
      return values;
    });
    for (const background of ["brand-primary", "brand-hover", "brand-active"])
      expect(
        contrast(colors[background], colors["on-brand"]),
      ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(colors["brand-soft"], colors["on-brand"]),
    ).toBeGreaterThanOrEqual(3);
    expect(contrast(colors["brand-soft"], colors["on-brand"])).toBeLessThan(
      4.5,
    );
    expect(
      contrast(colors["brand-disabled"], colors["on-brand-disabled"]),
    ).toBeGreaterThanOrEqual(4.5);
    for (const background of ["page", "card"])
      expect(
        contrast(colors["text-secondary"], colors[background]),
      ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(colors["field-placeholder"], colors.card),
    ).toBeGreaterThanOrEqual(4.5);
  });
}

function hex(value: string) {
  return value.length === 4
    ? "#" + [...value.slice(1)].map((c) => c + c).join("")
    : value;
}
function luminance(value: string) {
  const c = hex(value)
    .slice(1)
    .match(/../g)!
    .map((v) => parseInt(v, 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
}
function contrast(a: string, b: string) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

async function screenshot(page: Page, name: string) {
  if (capture)
    await page.screenshot({
      path: test.info().outputPath(`${capture}-${name}.png`),
      animations: "disabled",
    });
}
for (const appearance of ["light", "dark"] as const) {
  test(`monochrome ${appearance} surfaces, focus, dialogs and responsive forms`, async ({
    page,
  }) => {
    await page.emulateMedia({
      colorScheme: appearance,
      reducedMotion: "reduce",
    });
    const character = await (
      await page.request.post(`${api}/characters`, {
        data: {
          name: "Sora",
          avatar: "moon",
          description: "A quiet space to think. 安静的思考空间。",
          personality: "Thoughtful, curious, and concise.",
        },
      })
    ).json();
    const conversation = await (
      await page.request.post(`${api}/conversations`, {
        data: { title: "A little room to think", characterId: character.id },
      })
    ).json();
    for (const [role, content] of [
      [
        "USER",
        "How do you find a little calm in a busy day?\n忙碌之中，也想留一点安静。",
      ],
      [
        "ASSISTANT",
        "<action>Sets a notebook beside the window.</action>\nStart with one small thing. A few quiet minutes, a warm drink, or a thought you want to keep.\n\n小さな一歩から。 We can take our time.",
      ],
    ])
      await page.request.post(
        `${api}/conversations/${conversation.id}/messages`,
        { data: { role, content } },
      );
    await page.goto(`/?conversation=${conversation.id}`);
    await expect(
      page.getByRole("article", { name: "Assistant message", exact: true }),
    ).toBeVisible();
    await screenshot(page, `${appearance}-chat`);
    if (capture !== "before") {
      const values = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        const probe = document.createElement("span");
        document.body.append(probe);
        const colors = Object.fromEntries(
          [
            "canvas",
            "surface",
            "sidebar",
            "surface-raised",
            "hover",
            "active",
            "primary",
            "on-primary",
            "ink",
            "muted",
            "line",
            "input-line",
            "focus",
            "user-bubble",
          ].map((name) => {
            probe.style.color = `var(--color-${name})`;
            const rgb = getComputedStyle(probe)
              .color.match(/\d+/g)!
              .slice(0, 3);
            return [
              name,
              "#" +
                rgb
                  .map((v) => Number(v).toString(16).padStart(2, "0"))
                  .join(""),
            ];
          }),
        );
        probe.remove();
        return {
          canvas: colors.canvas,
          ink: colors.ink,
          colors,
          scheme: style.colorScheme,
        };
      });
      expect(hex(values.canvas)).toBe(
        appearance === "dark" ? "#121212" : "#ffffff",
      );
      expect(hex(values.ink)).toBe(
        appearance === "dark" ? "#f5f5f5" : "#171717",
      );
      expect(values.scheme).toBe(appearance);
      // The neutral user bubble intentionally has a slight cool tint.
      for (const [name, value] of Object.entries(values.colors)) {
        if (name === "user-bubble") continue;
        const c = hex(value).slice(1).match(/../g)!;
        expect(c[0]).toBe(c[1]);
        expect(c[1]).toBe(c[2]);
      }
      for (const surface of [
        "canvas",
        "surface",
        "sidebar",
        "surface-raised",
        "hover",
        "active",
        "user-bubble",
      ]) {
        expect(
          contrast(values.colors.muted, values.colors[surface]),
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrast(values.colors.ink, values.colors[surface]),
        ).toBeGreaterThanOrEqual(4.5);
      }
      expect(
        contrast(values.colors.primary, values.colors["on-primary"]),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(values.colors["input-line"], values.colors["surface-raised"]),
      ).toBeGreaterThanOrEqual(3);
      expect(
        contrast(values.colors.focus, values.colors.canvas),
      ).toBeGreaterThanOrEqual(3);
      const input = page.getByRole("textbox", {
        name: "Your message",
        exact: true,
      });
      await input.focus();
      expect(
        await page
          .locator(".chat-composer")
          .evaluate((el) => getComputedStyle(el).boxShadow),
      ).not.toBe("none");
      await actions(page, conversation.title).click();
      await expect(
        navigation(page).getByRole("button", {
          name: "Export JSON",
          exact: true,
        }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await navigation(page)
        .getByRole("button", { name: "Search chats", exact: true })
        .click();
      const dialog = page.getByRole("dialog", {
        name: "Search chats",
        exact: true,
      });
      await dialog.getByLabel("Search messages").fill("calm");
      await dialog.getByRole("button", { name: "Search", exact: true }).click();
      await expect(dialog.getByRole("link")).toHaveCount(1);
      await screenshot(page, `${appearance}-search`);
      await page.keyboard.press("Escape");
    }
    await page.goto(`/characters/${character.id}/edit`);
    await editorSection(page, "behavior");
    await expect(
      page.getByRole("heading", { name: "Edit Character", exact: true }),
    ).toBeVisible();
    await screenshot(page, `${appearance}-editor`);
    if (capture !== "before") {
      const portrait = page.getByRole("region", {
        name: "Character Portraits",
        exact: true,
      });
      await editorSection(page, "appearance");
      await portrait.scrollIntoViewIfNeeded();
      await expect(portrait).toBeVisible();
      await screenshot(page, `${appearance}-portraits`);
      await page.goto(`/characters/${character.id}/lore`);
      await expect(
        page.getByRole("heading", { name: "Character Lorebook", exact: true }),
      ).toBeVisible();
      await screenshot(page, `${appearance}-lore`);
      for (const width of [768, 390]) {
        await page.setViewportSize({ width, height: 844 });
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
      }
      await setLanguage(page, "zh-CN");
      await screenshot(page, `${appearance}-mobile`);
    }
  });
}
