import { test, expect, choose, chosen, setLanguage } from "./fixtures";
import {
  bubbleColors,
  bubblePaint,
  themes,
} from "../../app/features/theme/theme";

const group = { name: /^(Theme color|主题颜色)$/ };

test("the theme color is violet until Settings picks another, and is server-rendered after that", async ({
  page,
}) => {
  await page.goto("/settings");
  const html = page.locator("html");
  const options = page.getByRole("radiogroup", group);
  await expect(options.getByRole("radio")).toHaveCount(themes.length);
  await expect(chosen(options)).toHaveValue("VIOLET");
  await expect(html).toHaveAttribute("data-theme", "VIOLET");
  const primary = () =>
    html.evaluate((el) =>
      getComputedStyle(el).getPropertyValue("--color-brand-primary").trim(),
    );
  const seen = new Set<string>();
  for (const theme of themes) {
    await choose(options, theme);
    await expect(html).toHaveAttribute("data-theme", theme);
    seen.add(await primary());
  }
  expect(seen.size).toBe(themes.length);
  await choose(options, "GREEN");
  // The document already carries the saved theme, so no other color flashes first.
  expect(await (await page.request.get("/settings")).text()).toContain(
    'data-theme="GREEN"',
  );
  await page.goto("/characters");
  await expect(html).toHaveAttribute("data-theme", "GREEN");
  await page.goto("/settings");
  await expect(chosen(options)).toHaveValue("GREEN");
  await setLanguage(page, "zh-CN");
  await expect(options.getByText("墨绿", { exact: true })).toBeVisible();
  await expect(html).toHaveAttribute("data-theme", "GREEN");
});

for (const [speaker, name, initial] of [
  ["character", "Character bubble color", "LIGHT_VIOLET"],
  ["user", "Your bubble color", "LIGHT_GREEN"],
] as const)
  test(`the ${speaker} bubble color is its own unless Settings matches it to the theme`, async ({
    page,
  }) => {
    await page.goto("/settings");
    const options = page.getByRole("radiogroup", { name, exact: true });
    const theme = page.getByRole("radiogroup", group);
    const color = (token: string) =>
      page.locator("html").evaluate((el, name) => {
        const probe = document.createElement("span");
        probe.style.color = `var(--color-${name})`;
        el.append(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return value;
      }, `${speaker}-${token}`);
    await expect(options.getByRole("radio")).toHaveCount(bubbleColors.length);
    await expect(chosen(options)).toHaveValue(initial);
    await choose(options, "AUTO");
    await expect.poll(() => color("dialogue")).toMatch(/25[35]/);
    const violet = await color("bubble");
    await choose(theme, "GREEN");
    await expect.poll(() => color("bubble")).not.toBe(violet);
    await choose(options, "TERRACOTTA");
    await expect.poll(() => color("dialogue")).toBe("rgb(255, 255, 255)");
    await choose(options, "LIGHT_TERRACOTTA");
    await expect.poll(() => color("bubble")).toBe("rgb(243, 217, 203)");
    expect(await color("dialogue")).toBe("rgb(31, 34, 37)");
    await choose(theme, "BLUE");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "BLUE");
    expect(await color("bubble")).toBe("rgb(243, 217, 203)");
    // Server-rendered, and the other speaker's color is untouched.
    const other =
      speaker === "user"
        ? "--character-bubble-choice:var(--bubble-LIGHT_VIOLET)"
        : "--user-bubble-choice:var(--bubble-LIGHT_GREEN)";
    const html = await (await page.request.get("/settings")).text();
    expect(html).toContain(
      `--${speaker}-bubble-choice:var(--bubble-LIGHT_TERRACOTTA)`,
    );
    expect(html).toContain(other);
    await page.reload();
    await expect(chosen(options)).toHaveValue("LIGHT_TERRACOTTA");
    await choose(options, "AUTO");
    await expect.poll(() => color("bubble")).not.toBe("rgb(243, 217, 203)");
  });

for (const colorScheme of ["light", "dark"] as const)
  test(`every theme color is readable in ${colorScheme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/settings");
    const pairs: [string, string, number][] = [
      ["on-brand", "brand-primary", 4.5],
      ["on-brand", "brand-hover", 4.5],
      ["on-brand", "brand-active", 4.5],
      ["on-brand-disabled", "brand-disabled", 4.5],
      ["on-tint", "tint", 4.5],
      ["on-tint", "tint-hover", 4.5],
      ["link", "canvas", 4.5],
      ["link", "surface", 4.5],
      ["ink", "hero-from", 4.5],
      ["ink", "hero-to", 4.5],
      ["brand-primary", "hero-from", 3],
      ["character-dialogue", "character-bubble", 4.5],
      ["user-dialogue", "user-bubble", 4.5],
      ["focus", "canvas", 3],
      ["focus", "ground", 3],
      ["brand-primary", "ground", 3],
    ];
    const failures = await page.evaluate(
      ({ themes, bubbles, pairs }) => {
        const probe = document.createElement("span");
        document.body.append(probe);
        const luminance = (value: string) => {
          probe.style.color = value.startsWith("var(")
            ? value
            : `var(--color-${value})`;
          const [r, g, b] = getComputedStyle(probe)
            .color.match(/\d+/g)!
            .map((v) => Number(v) / 255)
            .map((v) =>
              v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
            );
          return r * 0.2126 + g * 0.7152 + b * 0.0722;
        };
        const found: string[] = [];
        for (const theme of themes) {
          document.documentElement.dataset.theme = theme;
          for (const [text, background, least] of pairs) {
            const a = luminance(text),
              b = luminance(background);
            const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
            if (ratio < least)
              found.push(`${theme} ${text}/${background} ${ratio.toFixed(2)}`);
          }
        }
        for (const { background, text } of bubbles) {
          const a = luminance(text),
            b = luminance(background);
          const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (ratio < 4.5) found.push(`${background} ${ratio.toFixed(2)}`);
        }
        probe.remove();
        return found;
      },
      {
        themes: [...themes],
        bubbles: bubbleColors.map((color) => bubblePaint("user", color)),
        pairs,
      },
    );
    expect(failures).toEqual([]);
  });
