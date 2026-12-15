import {
  chatTest as test,
  switchToGeneric,
  expect,
  input,
  userMessages,
  assistantMessages,
  finishReply,
  conversation,
  rename,
  setLanguage,
} from "./fixtures";
const api = "http://127.0.0.1:4199";
test("Unicode text renders incrementally and becomes one confirmed assistant message", async ({
  page,
}) => {
  const reads: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith(".data") || path.endsWith("/window")) reads.push(path);
  });
  await input(page).fill("Stream please");
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
  await expect(userMessages(page)).toHaveCount(1);
  await page.request.post(`${api}/__delta`);
  await expect(
    page.getByRole("article", { name: "Assistant is generating", exact: true }),
  ).toContainText("你好 🌙");
  await expect(assistantMessages(page)).toHaveCount(0);
  await finishReply(page);
  await expect(assistantMessages(page)).toHaveCount(1);
  await expect(
    page.getByRole("article", { name: "Assistant is generating", exact: true }),
  ).toHaveCount(0);
  await expect
    .poll(() => reads.filter((path) => path.endsWith("/window")).length)
    .toBe(2);
  expect(reads.filter((path) => path.endsWith(".data"))).toEqual([]);
  await page.reload();
  await expect(assistantMessages(page)).toHaveCount(1);
});
test("Stop discards partial output and Retry reuses the saved user message", async ({
  page,
}) => {
  await input(page).fill("Cancel this");
  await input(page).press("Enter");
  await expect(userMessages(page)).toHaveCount(1);
  await expect(input(page)).toHaveValue("");
  await page.request.post(`${api}/__delta`);
  await expect(
    page.getByRole("article", { name: "Assistant is generating", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Stop generating", exact: true })
    .click();
  await expect(
    page.getByRole("article", { name: "Assistant is generating", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Retry response", exact: true }),
  ).toBeVisible();
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(
              `${api}/__seed/api/v1/conversations/${new URL(page.url()).searchParams.get("conversation")}/messages`,
            )
          ).json()
        ).length,
    )
    .toBe(1);
  await page
    .getByRole("button", { name: "Retry response", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Stop generating", exact: true }),
  ).toBeVisible();
  await finishReply(page);
  await expect(userMessages(page)).toHaveCount(1);
  await expect(assistantMessages(page)).toHaveCount(1);
});
test("failed provider generation can retry without duplicating a saved user message", async ({
  page,
}) => {
  await page.request.post(`${api}/__fault`, {
    data: { method: "POST", path: "/messages", role: "ASSISTANT", status: 500 },
  });
  await input(page).fill("Retry me");
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
  await finishReply(page);
  await expect(page.getByRole("alert")).toBeVisible();
  await page
    .getByRole("button", { name: "Retry response", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Stop generating", exact: true }),
  ).toBeVisible();
  await finishReply(page);
  await expect(userMessages(page)).toHaveCount(1);
  await expect(assistantMessages(page)).toHaveCount(1);
});
test("partial responses stay in their original conversation across navigation", async ({
  page,
}) => {
  await rename(page, "New chat", "Stream origin");
  await input(page).fill("Origin");
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
  await page.request.post(`${api}/__delta`);
  await expect(
    page.getByRole("article", { name: "Assistant is generating", exact: true }),
  ).toBeVisible();
  await switchToGeneric(page);
  await expect(userMessages(page)).toHaveCount(0);
  await expect(
    page.getByRole("article", { name: "Assistant is generating", exact: true }),
  ).toHaveCount(0);
  await finishReply(page);
  await conversation(page, "Stream origin").click();
  await expect(assistantMessages(page)).toHaveCount(1);
});
test("missing API configuration keeps unsent text and is translated", async ({
  page,
}) => {
  await page.request.post(`${api}/__fault`, {
    data: {
      method: "POST",
      path: "/generate",
      status: 503,
      code: "generation_configuration",
    },
  });
  await input(page).fill("Keep my draft");
  await input(page).press("Enter");
  await expect(page.getByRole("alert")).toContainText(
    "The AI provider is not configured",
  );
  await expect(input(page)).toHaveValue("Keep my draft");
  await expect(userMessages(page)).toHaveCount(0);
  await setLanguage(page, "zh-CN");
  await expect(page.getByRole("alert")).toContainText("尚未配置 AI 服务");
});

test("the BFF rejects browser-authored assistant message persistence", async ({
  page,
}) => {
  const response = await page.request.post("/resources/mutations", {
    data: {
      operation: "message.create",
      id: "12345678-1234-1234-1234-123456789012",
      role: "assistant",
      content: "Forged assistant",
    },
  });
  expect(response.status()).toBe(400);
});

test("provider quota failures identify OpenAI billing instead of claiming the backend is down", async ({
  page,
}) => {
  await page.request.post(`${api}/__fault`, {
    data: {
      method: "POST",
      path: "/messages",
      role: "ASSISTANT",
      status: 429,
      code: "quotaExceeded",
    },
  });
  await input(page).fill("Check quota feedback");
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
  await finishReply(page);
  await expect(page.getByRole("alert")).toContainText(
    "AI provider credits or quota are exhausted",
  );
  await expect(userMessages(page)).toHaveCount(1);
  await expect(assistantMessages(page)).toHaveCount(0);
  await setLanguage(page, "zh-CN");
  await expect(page.getByRole("alert")).toContainText("AI 服务额度已耗尽");
});

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

test("successive replies keep confirmed messages visible while window reads are pending", async ({
  page,
}) => {
  const release = gate();
  await page.route(
    /\/resources\/conversations\/[^/]+\/window$/,
    async (route) => {
      await release.promise;
      await route.continue();
    },
  );
  try {
    for (const text of ["First turn", "Second turn"]) {
      await input(page).fill(text);
      await input(page).press("Enter");
      await expect(input(page)).toHaveValue("");
      if (text === "Second turn")
        await expect(assistantMessages(page)).toHaveCount(1);
      await finishReply(page);
    }
    await expect(userMessages(page)).toHaveCount(2);
    await expect(assistantMessages(page)).toHaveCount(2);
  } finally {
    release.release();
  }
});

// Hold the first window response after started. Newer reads can finish independently.
for (const outcome of [
  "complete",
  "switch",
  "retry",
  "refresh failure",
] as const) {
  test(`stream stays live during history refresh (${outcome})`, async ({
    page,
  }) => {
    await rename(page, "New chat", "Stream origin");
    const origin = page.url();
    if (outcome === "switch") {
      await switchToGeneric(page);
      await conversation(page, "Stream origin").click();
      await expect(page).toHaveURL(origin);
    }
    const snapshot = gate(),
      release = gate(),
      finished = gate();
    if (outcome === "refresh failure")
      await page.request.post(`${api}/__fault`, {
        data: { method: "GET", path: "/messages/window", status: 503 },
      });
    await page.route(
      /\/resources\/conversations\/[^/]+\/window$/,
      async (route) => {
        const response = await route.fetch();
        snapshot.release();
        await release.promise;
        try {
          await route.fulfill({ response });
        } finally {
          finished.release();
        }
      },
      { times: 1 },
    );
    try {
      await input(page).fill("Keep my live reply");
      await input(page).press("Enter");
      await snapshot.promise;
      await page.request.post(`${api}/__delta`);
      const partial = page.getByRole("article", {
        name: "Assistant is generating",
        exact: true,
      });
      await expect(partial).toContainText("你好 🌙");
      if (outcome === "refresh failure") {
        release.release();
        await finished.promise;
        await expect(page.getByRole("alert")).toBeVisible();
        await expect(partial).toContainText("你好 🌙");
      }
      if (outcome === "retry") {
        await page
          .getByRole("button", { name: "Stop generating", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Retry response", exact: true })
          .click();
        await expect
          .poll(async () =>
            (await page.request.get(`${api}/__generation-stats`)).json(),
          )
          .toMatchObject({ starts: 2, active: 1 });
        await page.request.post(`${api}/__delta`);
        await expect(partial).toContainText("你好 🌙");
      }
      if (outcome === "switch") {
        await conversation(page, "New chat").click();
        await expect(page).not.toHaveURL(origin);
        await expect(partial).toHaveCount(0);
      }
      await finishReply(page);
      if (outcome !== "switch")
        await expect(assistantMessages(page)).toHaveCount(1);
      release.release();
      await finished.promise;
      if (outcome === "switch") {
        await expect(page).not.toHaveURL(origin);
        await expect(assistantMessages(page)).toHaveCount(0);
        await conversation(page, "Stream origin").click();
      }
      await expect(userMessages(page)).toHaveCount(1);
      await expect(assistantMessages(page)).toHaveCount(1);
    } finally {
      release.release();
    }
  });
}
