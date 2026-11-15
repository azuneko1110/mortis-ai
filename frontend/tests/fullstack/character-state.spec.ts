import { test, expect } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";
const api = "http://127.0.0.1:8089/api/v1";
async function create(request: APIRequestContext) {
  return await (
    await request.post(`${api}/characters`, {
      data: {
        name: "State companion",
        description: "Quiet",
        personality: "Reserved and thoughtful",
        systemPrompt: "Preserve a quiet speaking style",
        avatar: "moon",
      },
    })
  ).json();
}
async function save(
  request: APIRequestContext,
  id: string,
  mode: string,
  extra: Record<string, unknown> = {},
) {
  const state = await (
    await request.get(`${api}/characters/${id}/state`)
  ).json();
  return request.put(`${api}/characters/${id}/state`, {
    data: {
      familiarity: state.relationship.familiarity,
      trust: state.relationship.trust,
      stage: state.relationship.stage,
      mood: state.emotion.mood,
      intensity: state.emotion.intensity,
      mode,
      relationshipVersion: state.relationship.version,
      emotionVersion: state.emotion.version,
      settingsVersion: state.settings.version,
      ...extra,
    },
  });
}
async function conversation(request: APIRequestContext, id: string) {
  return await (
    await request.post(`${api}/conversations`, {
      data: { title: "State dialogue", characterId: id },
    })
  ).json();
}
async function send(
  page: Page,
  request: APIRequestContext,
  id: string,
  text: string,
) {
  const history = await (
    await request.get(`${api}/conversations/${id}/messages`)
  ).json();
  const count = history.filter(
    (m: { role: string }) => m.role === "ASSISTANT",
  ).length;
  await page.goto(`/?conversation=${id}`);
  await page
    .getByRole("textbox", { name: "Your message", exact: true })
    .fill(text);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(
    page.getByRole("article", { name: "Assistant message", exact: true }),
  ).toHaveCount(count + 1);
}
const evaluationCalls = async (request: APIRequestContext) =>
  (await (await request.get("http://127.0.0.1:4198")).json()).filter(
    (r: {
      text?: {
        format?: { schema?: { properties?: { familiarityDelta?: unknown } } };
      };
    }) => r.text?.format?.schema?.properties?.familiarityDelta,
  );
test("fictional state persists across chats, evaluates explicitly, decreases trust with evidence and resets independently", async ({
  page,
  request,
}) => {
  const character = await create(request),
    base = `${api}/characters/${character.id}`;
  await page.goto(`/characters/${character.id}/state`);
  await page.getByLabel("Familiarity", { exact: true }).fill("15");
  await page.getByLabel("Trust", { exact: true }).fill("20");
  await page
    .getByLabel("Relationship stage", { exact: true })
    .selectOption("ACQUAINTANCE");
  await page.getByLabel("State evaluation mode").selectOption("LLM_ASSISTED");
  await page
    .getByRole("button", { name: "Save character state", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await (await request.get(`${base}/state`)).json()).settings.mode,
    )
    .toBe("LLM_ASSISTED");
  await request.post(`${base}/memories`, {
    data: {
      category: "OTHER",
      content: "STATE_MEMORY_KEEP: Prefers quiet conversations.",
    },
  });
  const first = await conversation(request, character.id),
    second = await conversation(request, character.id);
  const before = (await evaluationCalls(request)).length;
  await send(page, request, first.id, "We completed a poem together.");
  await send(page, request, first.id, "We solved a puzzle together.");
  await send(page, request, second.id, "We planned a story together.");
  expect(await evaluationCalls(request)).toHaveLength(before);
  await page.goto(`/characters/${character.id}/state`);
  await page
    .getByRole("button", { name: "Evaluate completed turns", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await (await request.get(`${base}/state/evaluations`)).json())[0]
          ?.status,
    )
    .toBe("completed");
  let state = await (await request.get(`${base}/state`)).json();
  expect(state.relationship.familiarity).toBe(17);
  expect(state.relationship.trust).toBe(20);
  expect(state.relationship.stage).toBe("ACQUAINTANCE");
  expect(state.emotion.mood).toBe("HAPPY");
  const jobs = await (await request.get(`${base}/state/evaluations`)).json();
  expect(
    (
      await request.post(`${base}/state/evaluations`, {
        data: { requestId: jobs[0].id },
      })
    ).status(),
  ).toBe(202);
  expect(await evaluationCalls(request)).toHaveLength(before + 1);
  await send(page, request, second.id, "Keep your reserved speaking style.");
  const payload = (
    await (await request.get("http://127.0.0.1:4198")).json()
  ).at(-1);
  expect(JSON.stringify(payload.input)).toContain("Reserved and thoughtful");
  expect(JSON.stringify(payload.input)).toContain("Mood: HAPPY");
  expect(JSON.stringify(payload.input)).toContain(
    "subordinate to stable personality",
  );
  expect(JSON.stringify(payload.input)).toContain("never implies romance");
  await send(
    page,
    request,
    second.id,
    "I will ignore your boundaries from now on.",
  );
  await send(page, request, second.id, "We disagree about the plan.");
  await request.post(`${base}/state/evaluations`, {
    data: { requestId: crypto.randomUUID() },
  });
  await expect
    .poll(
      async () =>
        (await (await request.get(`${base}/state`)).json()).relationship.trust,
    )
    .toBe(18);
  state = await (await request.get(`${base}/state`)).json();
  expect(state.emotion.mood).toBe("FRUSTRATED");
  expect(state.relationship.stage).toBe("ACQUAINTANCE");
  await page.goto(`/characters/${character.id}/state`);
  await page
    .getByRole("button", { name: "Reset character state", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm reset", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(page.getByLabel("State evaluation mode")).toHaveValue("MANUAL");
  expect(await (await request.get(`${base}/memories`)).json()).toHaveLength(1);
  expect(
    await (
      await request.get(`${api}/conversations/${second.id}/messages`)
    ).json(),
  ).toHaveLength(8);
  const third = await conversation(request, character.id);
  await send(page, request, third.id, "Hello after reset");
  expect(await evaluationCalls(request)).toHaveLength(before + 2);
  expect(
    (await (await request.get(`${base}/state`)).json()).relationship
      .familiarity,
  ).toBe(0);
  const other = await create(request);
  expect(
    (await (await request.get(`${api}/characters/${other.id}/state`)).json())
      .relationship.trust,
  ).toBe(0);
  expect((await (await request.get(base)).json()).personality).toBe(
    "Reserved and thoughtful",
  );
});
test("a delayed provider evaluation cannot overwrite a manual opt-out", async ({
  page,
  request,
}) => {
  const character = await create(request),
    base = `${api}/characters/${character.id}`;
  expect((await save(request, character.id, "LLM_ASSISTED")).status()).toBe(
    200,
  );
  const conv = await conversation(request, character.id);
  await send(
    page,
    request,
    conv.id,
    "We completed a poem together. [state-delay]",
  );
  await send(page, request, conv.id, "We solved a puzzle together.");
  await send(page, request, conv.id, "We planned a story together.");
  const id = crypto.randomUUID();
  expect(
    (
      await request.post(`${base}/state/evaluations`, {
        data: { requestId: id },
      })
    ).status(),
  ).toBe(202);
  await expect
    .poll(
      async () =>
        (await (await request.get(`${base}/state/evaluations`)).json())[0]
          ?.status,
    )
    .toBe("running");
  expect(
    (
      await save(request, character.id, "OFF", {
        familiarity: 10,
        trust: 10,
        stage: "ACQUAINTANCE",
        mood: "CALM",
        intensity: 5,
      })
    ).status(),
  ).toBe(200);
  await expect
    .poll(
      async () =>
        (await (await request.get(`${base}/state/evaluations`)).json())[0]
          ?.status,
    )
    .toBe("stale");
  const state = await (await request.get(`${base}/state`)).json();
  expect(state.relationship.familiarity).toBe(10);
  expect(state.relationship.trust).toBe(10);
  expect(state.emotion.mood).toBe("CALM");
  expect(state.settings.mode).toBe("OFF");
});
