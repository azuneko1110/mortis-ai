import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.request.post("http://127.0.0.1:4199/__reset");
});

for (const theme of ["light", "dark"] as const) {
  test(`${theme} login is compact, keyboard accessible and scrollable on short mobile viewports`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/login");
    const card = page.getByRole("region", {
      name: "Welcome back",
      exact: true,
    });
    const email = page.getByLabel("Email", { exact: true });
    const password = page.getByLabel("Password", { exact: true });
    const submit = page.getByRole("button", { name: "Sign in", exact: true });
    await expect(submit).toBeEnabled();
    expect((await card.boundingBox())!.width).toBe(420);
    await expect(card).toHaveCSS("padding", "36px");
    await expect(card).toHaveCSS("border-radius", "20px");
    await expect(card).toHaveCSS("box-shadow", "none");
    await expect(page.getByRole("heading", { name: "Welcome back" })).toHaveCSS(
      "font-size",
      "30px",
    );
    await expect(
      page.getByText("Continue your story.", { exact: true }),
    ).toBeVisible();
    const logo = card.locator("img");
    await expect(logo).toHaveAttribute("src", "/mortis.png");
    expect((await logo.boundingBox())!.width).toBe(40);
    expect((await logo.boundingBox())!.height).toBe(40);
    await expect(card.getByRole("link")).toHaveCount(0);
    await expect(card.getByRole("button")).toHaveCount(2);
    if (theme === "light") {
      await expect(page.getByRole("main")).toHaveCSS(
        "background-color",
        "rgb(248, 247, 251)",
      );
      await expect(card).toHaveCSS("background-color", "rgb(255, 255, 255)");
      await expect(card).toHaveCSS("border-color", "rgb(234, 231, 240)");
      await expect(email).toHaveCSS("border-color", "rgb(220, 217, 229)");
      await email.hover();
      await expect(email).toHaveCSS("border-color", "rgb(201, 196, 216)");
    }
    await page.keyboard.press("Tab");
    await expect(email).toBeFocused();
    for (const field of [email, password]) {
      await field.focus();
      await expect(field).toHaveCSS("height", "48px");
      await expect(field).toHaveCSS("font-size", "16px");
      await expect(field).toHaveCSS("border-radius", "12px");
      await expect(field).toHaveCSS("border-color", "rgb(153, 133, 207)");
      await expect(field).toHaveCSS("outline-style", "none");
      await expect(field).toHaveCSS(
        "box-shadow",
        "rgba(153, 133, 207, 0.16) 0px 0px 0px 3px",
      );
    }
    // Preserve password-manager contracts and values through a keyboard toggle.
    await expect(email).toHaveAttribute("autocomplete", "username");
    await expect(password).toHaveAttribute("autocomplete", "current-password");
    await email.fill("member@example.test");
    await password.fill("fixture-password");
    await page.keyboard.press("Tab");
    const toggle = page.getByRole("button", {
      name: "Show password",
      exact: true,
    });
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveCSS("outline-color", "rgb(153, 133, 207)");
    await expect(toggle).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await page.keyboard.press("Space");
    await expect(password).toHaveAttribute("type", "text");
    await expect(password).toHaveValue("fixture-password");
    await page.keyboard.press("Space");
    await expect(password).toHaveAttribute("type", "password");
    await expect(password).toHaveValue("fixture-password");
    await page.keyboard.press("Tab");
    await expect(submit).toBeFocused();
    await expect(submit).toHaveCSS("outline-style", "none");
    await expect(submit).toHaveCSS(
      "box-shadow",
      "rgba(127, 104, 187, 0.18) 0px 0px 0px 3px",
    );
    await expect(submit).toHaveCSS("height", "48px");
    await expect(submit).toHaveCSS("border-radius", "8px");
    await expect(submit).toHaveCSS("background-color", "rgb(127, 104, 187)");
    await submit.hover();
    await expect(submit).toHaveCSS("background-color", "rgb(114, 91, 174)");
    await email.focus();
    await page.screenshot({
      path: test.info().outputPath(`login-${theme}-desktop.png`),
    });
    await page.setViewportSize({ width: 320, height: 844 });
    await expect(card).toHaveCSS("padding", "24px");
    await expect(submit).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: test.info().outputPath(`login-${theme}-mobile.png`),
    });
    await page.setViewportSize({ width: 320, height: 350 });
    await password.focus();
    await submit.scrollIntoViewIfNeeded();
    await expect(submit).toBeInViewport();
    await email.scrollIntoViewIfNeeded();
    await expect(email).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
}
