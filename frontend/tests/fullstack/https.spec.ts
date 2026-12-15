import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, api, provider, httpsOrigin, login } from "./fixtures";
import type { APIRequestContext, Page } from "@playwright/test";

async function sample(request: APIRequestContext, label: string) {
  const control = `http://127.0.0.1:${process.env.MORTIS_FULLSTACK_READY_PORT}`;
  const { directory } = await (await request.get(`${control}/ready`)).json();
  const { controlKey } = JSON.parse(
    readFileSync(join(directory, "identities.json"), "utf8"),
  );
  expect(
    (
      await request.post(`${control}/sample/${label}`, {
        headers: { "X-Fixture-Key": controlKey },
      })
    ).status(),
  ).toBe(204);
}

test.describe("production HTTPS path", () => {
  test.skip(!httpsOrigin, "Requires the isolated HTTPS image harness");

  test("HTTPS router forms accept the real origin and reject forged origins with valid CSRF", async ({
    request,
    token,
  }) => {
    const character = await (
      await request.post(`${api}/characters`, {
        data: { name: "Origin boundary" },
      })
    ).json();
    const path = `/characters/${character.id}/memories.data`;
    const form = {
      _csrf: token,
      intent: "settings",
      extractionMode: "RULE_BASED",
    };
    for (const origin of ["https://evil.example", "http://localhost"]) {
      const denied = await request.post(path, {
        headers: { Origin: origin },
        form,
      });
      expect(denied.status()).toBe(400);
    }
    expect(
      (
        await (
          await request.get(`${api}/characters/${character.id}/memory-settings`)
        ).json()
      ).extractionMode,
    ).toBe("OFF");
    const accepted = await request.post(path, {
      headers: { Origin: httpsOrigin! },
      form,
    });
    expect(accepted.status()).toBe(202); // React Router single-fetch redirect.
    expect(
      (
        await (
          await request.get(`${api}/characters/${character.id}/memory-settings`)
        ).json()
      ).extractionMode,
    ).toBe("RULE_BASED");
  });

  test("Chromium trusts only the run CA and HTTP redirects to HTTPS", async ({
    page,
    context,
    baseURL,
  }) => {
    const document = await page.goto("/");
    expect(document?.headers()["cache-control"]).toContain("private");
    expect(document?.headers()["cache-control"]).toContain("no-store");
    expect(await page.evaluate(() => window.isSecureContext)).toBe(true);
    const untrusted = await chromium.launch({ args: [] });
    try {
      const tab = await untrusted.newPage();
      let rejected = false;
      try {
        await tab.goto(`${baseURL}/login`);
      } catch (error) {
        rejected = /ERR_CERT_AUTHORITY_INVALID/.test(String(error));
      }
      expect(rejected).toBe(true);
    } finally {
      await untrusted.close();
    }
    const redirect = await context.request.get(
      `${process.env.MORTIS_HTTPS_HTTP_ORIGIN}/login?returnTo=%2Fcharacters`,
      { maxRedirects: 0 },
    );
    expect(redirect.status()).toBe(308);
    expect(redirect.headers().location).toBe(
      `${baseURL}/login?returnTo=%2Fcharacters`,
    );
  });

  test("Caddy discards forged forwarded headers", async ({ context }) => {
    const response = await context.request.get(`${provider}/__headers`, {
      headers: {
        "X-Forwarded-For": "198.51.100.42",
        "X-Forwarded-Proto": "http",
        "X-Forwarded-Host": "forged.example.invalid",
      },
    });
    const headers = await response.json();
    expect(headers.forwardedFor).not.toContain("198.51.100.42");
    expect(headers.forwardedProto).toBe("https");
    expect(headers.forwardedHost).toBe(new URL(httpsOrigin!).host);
  });

  test("anonymous mutations and a rejected browser save never create data or retry", async ({
    browser,
    baseURL,
    page,
    request,
  }) => {
    const anonymous = await browser.newContext({ baseURL });
    try {
      const response = await anonymous.request.post("/resources/mutations", {
        data: { operation: "character.create", input: { name: "Denied" } },
      });
      expect([401, 403]).toContain(response.status());
      expect(response.headers()["content-type"]).toContain("application/json");
    } finally {
      await anonymous.close();
    }
    let mutations = 0;
    await page.route("**/resources/mutations", async (route) => {
      mutations++;
      await route.continue({
        headers: { ...route.request().headers(), "x-csrf-token": "invalid" },
      });
    });
    await page.goto("/characters/new");
    await page
      .getByRole("textbox", { name: /Character Name/ })
      .fill("Rejected HTTPS save");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page
        .getByRole("region", { name: "Create Character", exact: true })
        .getByRole("alert"),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Save", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Reload to restore secure controls" }),
    ).toBeVisible();
    expect(await (await request.get(`${api}/characters`)).json()).toEqual([]);
    expect(mutations).toBe(1);
  });

  test("browser disconnect cancels the HTTP stream without replaying generation", async ({
    page,
    request,
    token,
  }) => {
    const conversation = await (
      await request.post(`${api}/conversations`, {
        data: { title: "Disconnect HTTPS" },
      })
    ).json();
    const marker = `HTTPS disconnect ${crypto.randomUUID()} [https-hold]`;
    await page.goto("/");
    const result = await page.evaluate(
      async ({ id, marker, token }) => {
        const controller = new AbortController();
        const response = await fetch("/resources/generate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-TOKEN": token,
          },
          body: JSON.stringify({
            conversationId: id,
            requestId: crypto.randomUUID(),
            content: marker,
          }),
          signal: controller.signal,
        });
        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        let received = "";
        while (!received.includes("event: delta")) {
          const { value, done } = await reader.read();
          if (done) break;
          received += decoder.decode(value);
          if (/event:\s*delta/.test(received)) break;
        }
        controller.abort();
        return (
          /event:\s*delta/.test(received) &&
          !/event:\s*completed/.test(received)
        );
      },
      { id: conversation.id, marker, token },
    );
    expect(result).toBe(true);
    await expect
      .poll(
        async () => {
          const streams = await (
            await request.get(`${provider}/__streams`)
          ).json();
          return streams.some(
            (s: { marker: string; closed: boolean; completed: boolean }) =>
              s.marker === marker && s.closed && !s.completed,
          );
        },
        { timeout: 12_000 },
      )
      .toBe(true);
    const calls = await (await request.get(provider)).json();
    expect(
      calls.filter(
        (c: { input: { content: string }[] }) =>
          c.input.at(-1)?.content === marker,
      ),
    ).toHaveLength(1);
    expect(
      (
        await (
          await request.get(`${api}/conversations/${conversation.id}/messages`)
        ).json()
      ).map((m: { role: string }) => m.role),
    ).toEqual(["USER"]);
  });

  test("three concurrent HTTPS streams remain incremental within resource limits", async ({
    page,
    request,
    token,
    browser,
    accounts,
    baseURL,
  }) => {
    async function create(
      client: APIRequestContext,
      csrf: string,
      title: string,
    ) {
      const response = await client.post(`${api}/conversations`, {
        headers: { "X-CSRF-TOKEN": csrf },
        data: { title },
      });
      expect(response.ok()).toBe(true);
      return (await response.json()).id as string;
    }
    function stream(page: Page, ids: string[], token: string) {
      return page.evaluate(
        async ({ ids, token }) =>
          Promise.all(
            ids.map(async (id) => {
              const response = await fetch("/resources/generate", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "X-CSRF-TOKEN": token,
                },
                body: JSON.stringify({
                  conversationId: id,
                  requestId: crypto.randomUUID(),
                  content: `Concurrency ${id} [https-hold]`,
                }),
              });
              const reader = response.body!.getReader();
              let text = "",
                partial = false;
              for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                text += new TextDecoder().decode(value);
                if (
                  /event:\s*delta/.test(text) &&
                  !/event:\s*completed/.test(text)
                )
                  partial = true;
              }
              return { partial, complete: /event:\s*completed/.test(text) };
            }),
          ),
        { ids, token },
      );
    }
    // Respect the production limit of two active streams per user.
    const other = await browser.newContext({ baseURL });
    try {
      const otherToken = await login(other.request, accounts[1]);
      const otherPage = await other.newPage();
      const first = [
        await create(request, token, "Concurrent 0"),
        await create(request, token, "Concurrent 1"),
      ];
      const third = await create(other.request, otherToken, "Concurrent 2");
      const ids = [...first, third];
      await Promise.all([page.goto("/"), otherPage.goto("/")]);
      const running = Promise.all([
        stream(page, first, token),
        stream(otherPage, [third], otherToken),
      ]);
      await expect
        .poll(
          async () =>
            (await (await request.get(`${provider}/__streams`)).json()).filter(
              (s: { marker: string; closed: boolean }) =>
                ids.some((id) => s.marker.includes(id)) && !s.closed,
            ).length,
        )
        .toBe(3);
      await sample(request, "concurrent-sse");
      await sample(request, "active-sse");
      expect((await running).flat()).toEqual(
        ids.map(() => ({ partial: true, complete: true })),
      );
      for (const id of ids)
        expect(
          (
            await (
              await (id === third ? other.request : request).get(
                `${api}/conversations/${id}/messages`,
              )
            ).json()
          ).map((m: { role: string }) => m.role),
        ).toEqual(["USER", "ASSISTANT"]);
    } finally {
      await other.close();
    }
  });

  test("provider deadline reaches the browser as an SSE error without replay", async ({
    request,
  }) => {
    const conversation = await (
      await request.post(`${api}/conversations`, {
        data: { title: "HTTPS deadline" },
      })
    ).json();
    const marker = `HTTPS deadline ${crypto.randomUUID()} [https-timeout]`;
    const response = await request.post("/resources/generate", {
      data: {
        conversationId: conversation.id,
        requestId: crypto.randomUUID(),
        content: marker,
      },
      timeout: 40_000,
    });
    expect(response.status()).toBe(200);
    const text = await response.text();
    expect(text).toMatch(/event:\s*error/);
    expect(text).toMatch(/"code"\s*:\s*"timeout"/);
    expect(text).not.toMatch(/event:\s*completed/);
    const calls = await (await request.get(provider)).json();
    expect(
      calls.filter(
        (c: { input: { content: string }[] }) =>
          c.input.at(-1)?.content === marker,
      ),
    ).toHaveLength(1);
    expect((await request.get("/auth/me")).status()).toBe(200);
  });

  test("persisted history hydrates without errors in a different browser timezone", async ({
    browser,
    baseURL,
    accounts,
    request,
  }) => {
    const conversation = await (
      await request.post(`${api}/conversations`, {
        data: { title: "Timezone history" },
      })
    ).json();
    await request.post("/resources/generate", {
      data: {
        conversationId: conversation.id,
        requestId: crypto.randomUUID(),
        content: "Timezone persisted turn",
      },
    });
    const context = await browser.newContext({
      baseURL,
      timezoneId: "Asia/Tokyo",
    });
    try {
      await login(context.request, accounts[0]);
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`/?conversation=${conversation.id}`);
      await expect(
        page.getByRole("article", { name: "Assistant message", exact: true }),
      ).toHaveCount(1);
      await expect(
        page.getByRole("button", { name: "Log out", exact: true }),
      ).toBeEnabled();
      const timestamp = page
        .getByRole("article", { name: "Assistant message", exact: true })
        .locator("time");
      const stored = await timestamp.getAttribute("datetime");
      await expect(timestamp).toHaveText(
        new Intl.DateTimeFormat("en-US", {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "Asia/Tokyo",
        }).format(new Date(stored!)),
      );
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("portrait resource APIs preserve binary and privacy headers through HTTPS", async ({
    request,
  }) => {
    const character = await (
      await request.post(`${api}/characters`, {
        data: { name: "HTTPS portrait" },
      })
    ).json();
    const path = `/resources/portraits/${character.id}/DEFAULT`;
    const upload = await request.post(path, {
      headers: { Origin: httpsOrigin! },
      multipart: {
        file: {
          name: "fixture.png",
          mimeType: "image/png",
          buffer: readFileSync(
            "../backend/src/test/resources/portraits/static.png",
          ),
        },
      },
    });
    expect(upload.status()).toBe(200);
    expect((await upload.json()).ok).toBe(true);
    const image = await request.get(path);
    expect(image.status()).toBe(200);
    expect(image.headers()["content-type"]).toContain("image/png");
    expect(image.headers()["cache-control"]).toContain("private");
    expect(image.headers()["x-content-type-options"]).toBe("nosniff");
    expect((await image.body()).subarray(1, 4).toString()).toBe("PNG");
    const removed = await request.post(path, {
      headers: { Origin: httpsOrigin! },
      form: { intent: "delete" },
    });
    expect(removed.status()).toBe(200);
    expect((await removed.json()).ok).toBe(true);
    expect((await request.get(path)).status()).toBe(404);
  });
});
