import { test, expect, choose, chosen, setLanguage } from "./fixtures";
import { themes, userBubbles } from "../../app/features/theme/theme";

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

test("the reader's bubble color follows the theme until Settings picks its own", async ({
  page,
}) => {
  await page.goto("/settings");
  const html = page.locator("html");
  const options = page.getByRole("radiogroup", {
    name: "Your bubble color",
    exact: true,
  });
  const color = () =>
    html.evaluate((el) =>
      getComputedStyle(el).getPropertyValue("--color-user-bubble").trim(),
    );
  await expect(options.getByRole("radio")).toHaveCount(userBubbles.length);
  await expect(chosen(options)).toHaveValue("AUTO");
  const violet = await color();
  await choose(page.getByRole("radiogroup", group), "GREEN");
  await expect.poll(color).not.toBe(violet);
  await choose(options, "TERRACOTTA");
  await expect(html).toHaveAttribute("data-user-bubble", "TERRACOTTA");
  const picked = await color();
  await choose(page.getByRole("radiogroup", group), "BLUE");
  await expect(html).toHaveAttribute("data-theme", "BLUE");
  expect(await color()).toBe(picked);
  expect(await (await page.request.get("/settings")).text()).toContain(
    'data-user-bubble="TERRACOTTA"',
  );
  await page.reload();
  await expect(chosen(options)).toHaveValue("TERRACOTTA");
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
      ({ themes, userBubbles, pairs }) => {
        const probe = document.createElement("span");
        document.body.append(probe);
        const luminance = (name: string) => {
          probe.style.color = `var(--color-${name})`;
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
        for (const bubble of userBubbles) {
          document.documentElement.dataset.userBubble = bubble;
          const a = luminance("user-dialogue"),
            b = luminance("user-bubble");
          const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (ratio < 4.5) found.push(`bubble ${bubble} ${ratio.toFixed(2)}`);
        }
        probe.remove();
        return found;
      },
      { themes: [...themes], userBubbles: [...userBubbles], pairs },
    );
    expect(failures).toEqual([]);
  });
