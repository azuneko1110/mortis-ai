import { test, expect, setLanguage } from "./fixtures";
import type { Page } from "@playwright/test";
async function openState(page: Page) {
  const c = await (
    await page.request.post("http://127.0.0.1:4199/__seed/api/v1/characters", {
      data: {
        name: "State companion",
        description: "Quiet",
        personality: "Reserved",
        systemPrompt: "Use Chinese",
        avatar: "moon",
      },
    })
  ).json();
  await page.goto(`/characters/${c.id}`);
  await page
    .getByRole("link", { name: "Relationship and mood", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Relationship and mood", exact: true }),
  ).toBeVisible();
  return c.id;
}
test("manual relationship and mood persist while evaluation needs explicit opt-in", async ({
  page,
}) => {
  const id = await openState(page);
  await expect(page.getByLabel("State evaluation mode")).toHaveValue("MANUAL");
  await expect(
    page.getByRole("button", { name: "Evaluate completed turns", exact: true }),
  ).toBeDisabled();
  await page.getByLabel("Familiarity", { exact: true }).fill("15");
  await page.getByLabel("Trust", { exact: true }).fill("20");
  await page
    .getByLabel("Relationship stage", { exact: true })
    .selectOption("ACQUAINTANCE");
  await page.getByLabel("Current mood", { exact: true }).selectOption("CALM");
  await page.getByLabel("Mood intensity", { exact: true }).fill("30");
  await page.getByLabel("State evaluation mode").selectOption("LLM_ASSISTED");
  await page
    .getByRole("button", { name: "Save character state", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(
              `http://127.0.0.1:4199/__seed/api/v1/characters/${id}/state`,
            )
          ).json()
        ).settings.mode,
    )
    .toBe("LLM_ASSISTED");
  await page.reload();
  await expect(page.getByLabel("Familiarity", { exact: true })).toHaveValue(
    "15",
  );
  await expect(page.getByLabel("Current mood", { exact: true })).toHaveValue(
    "CALM",
  );
  await expect(
    page.getByRole("button", { name: "Evaluate completed turns", exact: true }),
  ).toBeEnabled();
  await page.getByText("View evaluation details", { exact: true }).click();
  await expect(page.getByText(/One additional paid request/)).toBeVisible();
  await setLanguage(page, "zh-CN");
  await expect(
    page.getByRole("heading", { name: "关系与情绪", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("熟悉度", { exact: true })).toHaveValue("15");
  await expect(page.getByLabel("当前情绪", { exact: true })).toHaveValue(
    "CALM",
  );
});
test("reset confirmation supports keyboard Escape focus and restores neutral manual defaults", async ({
  page,
}) => {
  await openState(page);
  await page.getByLabel("Familiarity", { exact: true }).fill("8");
  await page
    .getByRole("button", { name: "Save character state", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Save character state", exact: true }),
  ).toBeDisabled();
  await expect(
    page.locator('input[name="relationshipVersion"]').first(),
  ).toHaveValue("1");
  const trigger = page.getByRole("button", {
    name: "Reset character state",
    exact: true,
  });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: "Reset relationship and mood?",
  });
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "Confirm reset", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  // Keep loader revalidation pending after the reset action succeeds so focus
  // restoration cannot accidentally depend on a fast local response.
  await page.request.post("http://127.0.0.1:4199/__fault", {
    data: { method: "GET", path: "/state", delay: 700 },
  });
  await dialog
    .getByRole("button", { name: "Confirm reset", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByLabel("Familiarity", { exact: true })).toHaveValue(
    "0",
  );
  await expect(page.getByLabel("Current mood", { exact: true })).toHaveValue(
    "NEUTRAL",
  );
  await expect(page.getByLabel("State evaluation mode")).toHaveValue("MANUAL");
  await expect(trigger).toBeFocused();
});
test("state load outages and stale writes show safe retryable errors without discarding drafts", async ({
  page,
}) => {
  await openState(page);
  await page.request.post("http://127.0.0.1:4199/__fault", {
    data: { method: "GET", path: "/state", status: 503 },
  });
  await page.reload();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByLabel("Familiarity", { exact: true })).toBeVisible();
  await page.getByLabel("Familiarity", { exact: true }).fill("7");
  await page.request.post("http://127.0.0.1:4199/__fault", {
    data: {
      method: "PUT",
      path: "/state",
      status: 409,
      code: "state_conflict",
      delay: 700,
    },
  });
  await page
    .getByRole("button", { name: "Save character state", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Updating character state",
  );
  await expect(page.getByRole("alert")).toContainText(
    "Character state changed",
  );
  await expect(page.getByLabel("Familiarity", { exact: true })).toHaveValue(
    "7",
  );
  await page
    .getByRole("button", { name: "Save character state", exact: true })
    .click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

const api = "http://127.0.0.1:4199";
const save = (page: Page) =>
  page.getByRole("button", { name: "Save character state", exact: true });
const intensity = (page: Page) =>
  page.getByRole("spinbutton", { name: "Mood intensity", exact: true });
const slider = (page: Page) =>
  page.getByRole("slider", { name: "Adjust mood intensity", exact: true });
async function stored(page: Page, id: string) {
  return (
    await page.request.get(`${api}/__seed/api/v1/characters/${id}/state`)
  ).json();
}

test("neutral and non-neutral intensity controls stay synchronized and enforce bounds", async ({
  page,
}) => {
  const id = await openState(page);
  await expect(save(page)).toBeDisabled();
  await expect(page.getByRole("status")).toHaveText("All changes saved");
  await expect(slider(page)).toBeDisabled();
  await expect(intensity(page)).toHaveValue("0");
  await expect(intensity(page)).toHaveAttribute("readonly", "");
  await page.getByLabel("Current mood", { exact: true }).selectOption("HAPPY");
  await expect(intensity(page)).toHaveValue("1");
  await expect(slider(page)).toBeEnabled();
  await intensity(page).fill("40");
  await expect(slider(page)).toHaveValue("40");
  await slider(page).focus();
  await page.keyboard.press("ArrowRight");
  await expect(intensity(page)).toHaveValue("41");
  await intensity(page).fill("0");
  await save(page).click();
  await expect(intensity(page)).toBeFocused();
  expect((await stored(page, id)).emotion.mood).toBe("NEUTRAL");
  await intensity(page).fill("100");
  await page
    .getByLabel("Current mood", { exact: true })
    .selectOption("NEUTRAL");
  await expect(intensity(page)).toHaveValue("0");
  await expect(slider(page)).toBeDisabled();
  await page.getByLabel("Current mood", { exact: true }).selectOption("CALM");
  await expect(intensity(page)).toHaveValue("1");
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  expect((await stored(page, id)).emotion).toMatchObject({
    mood: "CALM",
    intensity: 1,
  });
});

test("refresh confirms dirty drafts and cancellation preserves exact edits", async ({
  page,
}) => {
  const id = await openState(page);
  await page.getByLabel("Familiarity", { exact: true }).fill("42");
  const refresh = page.getByRole("button", {
    name: "Refresh state",
    exact: true,
  });
  await refresh.click();
  const dialog = page.getByRole("dialog", {
    name: "Discard changes and refresh?",
    exact: true,
  });
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(refresh).toBeFocused();
  await expect(page.getByLabel("Familiarity", { exact: true })).toHaveValue(
    "42",
  );
  await refresh.click();
  await dialog
    .getByRole("button", { name: "Discard and refresh", exact: true })
    .click();
  await expect(page.getByLabel("Familiarity", { exact: true })).toHaveValue(
    "0",
  );
  await expect(page.getByRole("status")).toHaveText("All changes saved");
  expect((await stored(page, id)).relationship.version).toBe(0);
});

test("evaluation stays separate from saving and duplicate explicit submissions are blocked", async ({
  page,
}) => {
  await openState(page);
  let evaluations = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URLSearchParams(request.postData() ?? "").get("intent") === "evaluate"
    )
      evaluations++;
  });
  const evaluate = page.getByRole("button", {
    name: "Evaluate completed turns",
    exact: true,
  });
  const details = page.getByText("View evaluation details", { exact: true });
  await expect(page.getByText(/One additional paid request/)).not.toBeVisible();
  await details.click();
  await expect(page.getByText(/One additional paid request/)).toBeVisible();
  await page.getByLabel("State evaluation mode").selectOption("LLM_ASSISTED");
  await expect(evaluate).toBeDisabled();
  await expect(
    page.getByText(/Save your changes before evaluating/),
  ).toBeVisible();
  await save(page).click();
  await expect(evaluate).toBeEnabled();
  expect(evaluations).toBe(0);
  await page.request.post(`${api}/__fault`, {
    data: { method: "POST", path: "/evaluations", delay: 600 },
  });
  await evaluate.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(
    page.getByText(
      "State evaluation completed. Relationship stage requires manual selection.",
      { exact: true },
    ),
  ).toBeVisible();
  expect(evaluations).toBe(1);
});

test("reset with a dirty draft retains edits on failure and only discards after success", async ({
  page,
}) => {
  await openState(page);
  await page.getByLabel("Trust", { exact: true }).fill("8");
  await page
    .getByRole("button", { name: "Reset character state", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Reset relationship and mood?",
    exact: true,
  });
  await expect(dialog).toContainText(
    "unsaved relationship, mood, and evaluation settings",
  );
  await page.request.post(`${api}/__fault`, {
    data: { method: "POST", path: "/reset", status: 503 },
  });
  await dialog
    .getByRole("button", { name: "Confirm reset", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Trust", { exact: true })).toHaveValue("8");
  await dialog
    .getByRole("button", { name: "Confirm reset", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByLabel("Trust", { exact: true })).toHaveValue("0");
  await expect(save(page)).toBeDisabled();
});

test("score validation stays bounded and high scores never auto-promote the stage", async ({
  page,
}) => {
  const id = await openState(page);
  const familiarity = page.getByLabel("Familiarity", { exact: true });
  const trust = page.getByLabel("Trust", { exact: true });
  await familiarity.fill("101");
  await save(page).click();
  await expect(familiarity).toBeFocused();
  expect((await stored(page, id)).relationship.version).toBe(0);
  await familiarity.fill("100");
  await trust.fill("100");
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  await expect(
    page.getByLabel("Relationship stage", { exact: true }),
  ).toHaveValue("STRANGER");
  for (const [stage, values] of [
    ["Acquaintance", "1010"],
    ["Familiar", "3525"],
    ["Close", "7060"],
  ]) {
    await expect(
      page.getByRole("row").filter({
        has: page.getByRole("rowheader", { name: stage, exact: true }),
      }),
    ).toContainText(values);
  }
});

for (const width of [1440, 640, 639, 320]) {
  test(`dashboard cards and persistent actions remain usable at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 600 });
    await openState(page);
    const dashboard = page.locator(".character-state-dashboard");
    for (const name of [
      "Relationship",
      "Emotional presentation",
      "Optional evaluation",
    ]) {
      await expect(
        dashboard.getByRole("heading", { name, exact: true }),
      ).toHaveCount(1);
    }
    const cards = await dashboard
      .locator("fieldset.rounded-card")
      .evaluateAll((elements) =>
        elements.map((element) => {
          const bounds = element.getBoundingClientRect();
          return { top: bounds.top, bottom: bounds.bottom };
        }),
      );
    const expectedGap = width >= 640 ? 24 : 16;
    expect(cards).toHaveLength(3);
    for (let index = 1; index < cards.length; index++) {
      expect(cards[index].top - cards[index - 1].bottom).toBeCloseTo(
        expectedGap,
        1,
      );
    }
    const danger = await dashboard
      .getByRole("region", { name: "Reset state", exact: true })
      .boundingBox();
    expect(danger!.y - cards[2].bottom).toBeCloseTo(expectedGap, 1);
    const content = dashboard.locator("div.overflow-y-auto").first();
    await content.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    const footer = dashboard.locator("footer");
    await expect(save(page)).toBeInViewport();
    await expect(
      page.getByRole("button", { name: "Refresh state", exact: true }),
    ).toBeInViewport();
    await expect(
      footer.getByRole("button", {
        name: "Evaluate completed turns",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      footer.getByRole("button", {
        name: "Reset character state",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(save(page)).toHaveCSS("border-radius", "6px");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const reset = (await page
      .getByRole("button", { name: "Reset character state", exact: true })
      .boundingBox())!;
    expect(reset.y + reset.height).toBeLessThanOrEqual(
      (await footer.boundingBox())!.y,
    );
    await page.screenshot({
      path: test.info().outputPath(`state-dashboard-${width}.png`),
    });
    await content.evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.screenshot({
      path: test.info().outputPath(`state-dashboard-${width}-top.png`),
    });
  });
}

test("rapid saves submit once and background revalidation preserves dirty drafts", async ({
  page,
}) => {
  const id = await openState(page);
  const familiarity = page.getByLabel("Familiarity", { exact: true });
  await familiarity.fill("21");
  await page.request.post(`${api}/__fault`, {
    data: { method: "PUT", path: "/state", delay: 600 },
  });
  await save(page).evaluate((button: HTMLButtonElement) => {
    const form = button.form!;
    form.requestSubmit(button);
    form.requestSubmit(button);
  });
  await expect(save(page)).toBeDisabled();
  await expect
    .poll(async () => (await stored(page, id)).relationship.version)
    .toBe(1);
  await expect(
    page.locator('input[name="relationshipVersion"]').first(),
  ).toHaveValue("1");
  await familiarity.fill("22");
  // An independent writer changes the server while this draft is being edited.
  const current = await stored(page, id);
  await page.request.put(`${api}/__seed/api/v1/characters/${id}/state`, {
    data: {
      familiarity: 23,
      trust: 0,
      stage: "STRANGER",
      mood: "NEUTRAL",
      intensity: 0,
      mode: "MANUAL",
      relationshipVersion: current.relationship.version,
      emotionVersion: current.emotion.version,
      settingsVersion: current.settings.version,
    },
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(familiarity).toHaveValue("22");
  await save(page).click();
  await expect(page.getByRole("alert")).toContainText(
    "Character state changed",
  );
  await expect(familiarity).toHaveValue("22");
  expect((await stored(page, id)).relationship.familiarity).toBe(23);
});
