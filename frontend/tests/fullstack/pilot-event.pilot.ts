import { test as base, expect, api, provider, fixtureData } from "./fixtures";
// This separate configuration seeds one UUID-scoped character under the synthetic
// bootstrap account, leaving the standard full-stack catalog empty.
const test = base.extend({
  accounts: async ({ context }, use) => {
    const fixture = await fixtureData(context.request);
    if (!fixture.pilotCharacter)
      throw new Error("Pilot requires the isolated pilot configuration");
    await use(fixture.accounts);
  },
});
test("real chat unlocks a contextual invitation and its choice promotes once across chats and reset", async ({
  page,
  request,
  context,
  browser,
  accounts,
}) => {
  const { pilotCharacter: id } = await fixtureData(request);
  if (!id) throw new Error("Missing isolated pilot character");
  const eventId = "first-practice-together",
    statePath = `${api}/characters/${id}/state`,
    eventPath = `${api}/characters/${id}/events/${eventId}`;
  const read = async () => (await request.get(statePath)).json();
  const callsBefore = (await (await request.get(provider)).json()).length;
  const embeddingsBefore = (
    await (await request.get(`${provider}/__embeddings`)).json()
  ).length;
  expect((await (await request.get(eventPath)).json()).event.status).toBe(
    "LOCKED",
  );
  const sameName = await (
    await request.post(`${api}/characters`, {
      data: {
        name: "Practice companion",
        personality: "Enjoys guitar practice",
      },
    })
  ).json();
  expect(
    (
      await request.get(`${api}/characters/${sameName.id}/events/${eventId}`)
    ).status(),
  ).toBe(404);
  await page.goto(`/characters/${id}/state`);
  await expect(
    page
      .getByRole("row")
      .filter({
        has: page.getByRole("rowheader", { name: "Acquaintance", exact: true }),
      })
      .getByRole("cell"),
  ).toHaveText(["10", "5"]);
  await page.getByLabel("Familiarity", { exact: true }).fill("9");
  await page.getByLabel("Trust", { exact: true }).fill("5");
  await page
    .getByRole("switch", { name: "Enable basic progression", exact: true })
    .check();
  await expect(
    page.getByRole("switch", {
      name: "Enable natural event invitations",
      exact: true,
    }),
  ).not.toBeChecked();
  await page
    .getByRole("switch", {
      name: "Enable natural event invitations",
      exact: true,
    })
    .check();
  await page
    .getByRole("button", { name: "Save character state", exact: true })
    .click();
  await expect(
    page.locator(".character-state-dashboard footer").getByRole("status"),
  ).toHaveText("All changes saved");
  const first = await (
    await request.post(`${api}/conversations`, {
      data: { title: "Pilot practice", characterId: id },
    })
  ).json();
  await page.goto(`/?conversation=${first.id}`);
  const entry = () =>
    page.getByRole("button", { name: "Character Events", exact: true });
  const panel = () =>
    page.getByRole("dialog", { name: "Character events", exact: true });
  await entry().click();
  await expect(panel()).toContainText("Locked");
  await expect(
    panel().getByRole("button", { name: "Start event", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page
    .getByRole("textbox", { name: "Your message", exact: true })
    .fill(
      "We can practise the difficult guitar chord change slowly and listen to the rhythm together.",
    );
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const availabilityHint = page.getByRole("region", {
    name: "New character event unlocked",
    exact: true,
  });
  const invitation = page.getByRole("region", {
    name: "A character invitation",
    exact: true,
  });
  await expect(invitation).toBeVisible({ timeout: 10_000 });
  await expect(availabilityHint).toHaveCount(0);
  expect((await read()).settings.naturalEventInvitationsEnabled).toBe(true);
  expect((await (await request.get(eventPath)).json()).event.status).toBe(
    "AVAILABLE",
  );
  expect((await read()).relationship).toMatchObject({
    familiarity: 10,
    trust: 5,
    stage: "STRANGER",
  });
  const pending = (
    await (
      await request.get(`${api}/characters/${id}/events/invitations`)
    ).json()
  ).invitation;
  await invitation
    .getByRole("button", { name: "Accept invitation", exact: true })
    .click();
  await expect
    .poll(
      async () => (await (await request.get(eventPath)).json()).event.attemptId,
    )
    .toBe(pending.attemptId);
  await expect(panel()).toContainText(
    "Do you have a moment? Could you go through these few bars with me?",
  );
  const choices = panel()
    .getByRole("group", { name: "Event choices" })
    .getByRole("button");
  await expect(choices).toHaveCount(3);
  await page.setViewportSize({ width: 320, height: 740 });
  await expect(panel()).toBeInViewport();
  expect(
    await panel().evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: test.info().outputPath("first-practice-mobile.png"),
  });
  await page.reload();
  await entry().click();
  await panel()
    .getByRole("button", { name: "Continue event", exact: true })
    .click();
  const active = await (await request.get(eventPath)).json();
  expect(active.event.definitionVersion).toBe(4);
  const choice = active.choices.find(
    (c: { id: string }) => c.id === "keep-time",
  );
  await panel()
    .getByRole("button", {
      name: active.content.locales.en.choices[choice.id],
      exact: true,
    })
    .click();
  await expect(
    panel().getByRole("region", { name: "Event result" }),
  ).toContainText("The sheet music stays where you can both see it.");
  expect((await read()).relationship).toMatchObject({
    familiarity: 12,
    trust: 6,
    stage: "ACQUAINTANCE",
  });
  const identity = {
    definitionVersion: active.event.definitionVersion,
    epoch: 0,
    attemptId: active.event.attemptId,
    choiceId: "keep-time",
  };
  const receipt = await (
    await request.post(`${eventPath}/choices`, { data: identity })
  ).json();
  expect(
    await (
      await request.post(`${eventPath}/choices`, { data: identity })
    ).json(),
  ).toEqual(receipt);
  expect(
    (
      await request.post(`${eventPath}/choices`, {
        data: { ...identity, choiceId: "encourage" },
      })
    ).status(),
  ).toBe(409);
  // Real authentication/CSRF isolation for the configured private character.
  expect(
    (
      await context.request.post(`${eventPath}/choices`, { data: identity })
    ).status(),
  ).toBe(403);
  const other = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const { login } = await import("./fixtures");
    await login(other.request, accounts[1]);
    expect((await other.request.get(eventPath)).status()).toBe(404);
  } finally {
    await other.close();
  }
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(1);
  expect(
    await (
      await request.get(`${api}/conversations/${first.id}/messages`)
    ).json(),
  ).toHaveLength(2);
  const second = await (
    await request.post(`${api}/conversations`, {
      data: { title: "Another pilot dialogue", characterId: id },
    })
  ).json();
  await page.goto(`/?conversation=${second.id}`);
  expect(
    (await request.delete(`${api}/conversations/${first.id}`)).status(),
  ).toBe(204);
  await entry().click();
  await panel()
    .getByRole("button", { name: "View result", exact: true })
    .click();
  await expect(
    panel().getByRole("region", { name: "Event result" }),
  ).toContainText(receipt.content.locales.en.blocks.at(-1).text);
  await page.goto(`/characters/${id}/state`);
  await page
    .getByRole("button", { name: "Reset character state", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm reset", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect((await read()).settings.basicProgressionEnabled).toBe(false);
  expect((await read()).settings.naturalEventInvitationsEnabled).toBe(false);
  expect(
    (
      await request.post(
        `${api}/characters/${id}/events/invitations/${pending.id}/accept`,
        { data: {} },
      )
    ).status(),
  ).toBe(409);
  expect((await read()).relationship).toMatchObject({
    familiarity: 0,
    trust: 0,
    stage: "STRANGER",
  });
  expect((await (await request.get(eventPath)).json()).event).toMatchObject({
    epoch: 1,
    status: "LOCKED",
  });
  await page.getByLabel("Familiarity", { exact: true }).fill("10");
  await page.getByLabel("Trust", { exact: true }).fill("5");
  await page
    .getByRole("button", { name: "Save character state", exact: true })
    .click();
  await expect(
    page.locator(".character-state-dashboard footer").getByRole("status"),
  ).toHaveText("All changes saved");
  expect(
    (await request.post(`${eventPath}/choices`, { data: identity })).status(),
  ).toBe(409);
  await page.goto(`/?conversation=${second.id}`);
  await expect(availabilityHint).toBeVisible();
  await availabilityHint
    .getByRole("button", { name: "View event", exact: true })
    .click();
  await panel()
    .getByRole("button", { name: "Start event", exact: true })
    .click();
  await panel()
    .getByRole("group", { name: "Event choices" })
    .getByRole("button")
    .last()
    .click();
  await expect(
    panel().getByRole("region", { name: "Event result" }),
  ).toBeVisible();
  expect((await read()).relationship.stage).toBe("ACQUAINTANCE");
  expect(
    await (
      await request.get(`${api}/conversations/${second.id}/messages`)
    ).json(),
  ).toEqual([]);
  expect(
    (await (await request.get(provider)).json()).length - callsBefore,
  ).toBe(1);
  expect(
    (await (await request.get(`${provider}/__embeddings`)).json()).length,
  ).toBe(embeddingsBefore);
});
