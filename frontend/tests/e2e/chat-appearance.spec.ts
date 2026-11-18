import {
  test,
  expect,
  input,
  assistantMessages,
  userMessages,
  setLanguage,
} from "./fixtures";

const api = "http://127.0.0.1:4199/__seed/api/v1";

for (const theme of ["light", "dark"] as const) {
  for (const width of [1280, 320]) {
    test(`${theme} chat bubbles and character composer at ${width}px`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 844 });
      const character = await (
        await page.request.post(`${api}/characters`, {
          data: { name: "奏", expressionStyle: "ROLEPLAY", avatar: "moon" },
        })
      ).json();
      const conversation = await (
        await page.request.post(`${api}/conversations`, {
          data: { title: "A quiet conversation", characterId: character.id },
        })
      ).json();
      const long =
        "*奏伸出手，轻轻示范了一下手指的位置。*\n\n「" +
        "别死命按。食指侧一点，用硬的那一侧，贴着品丝。".repeat(35) +
        "」\n\n" +
        "unbroken".repeat(60);
      const mixed =
        "*奏停下来。*\n\nCRYCHIC那时候就在看了？\n\n台上像换了个人，这个我同意。\n\n*她皱起眉。*\n\n不过「不相上下」你收回去。\n\n*她放低声音。*\n\n这句我收下。";
      for (const [role, content] of [
        ["ASSISTANT", "Hello. こんにちは。"],
        ["USER", "*Keep my text literal.*\n谢谢！"],
        ["ASSISTANT", long],
        ["ASSISTANT", mixed],
        ["ASSISTANT", "*Only narration. 彼女は笑う。*"],
        [
          "ASSISTANT",
          "[[mortis-expression:v1]]\n[action]她轻轻点头。[/action][thought]Maybe this helps.[/thought][narration]The room is quiet.[/narration][dialogue]Try again.[/dialogue]",
        ],
      ]) {
        await page.request.post(
          `${api}/conversations/${conversation.id}/messages`,
          { data: { role, content } },
        );
      }
      await page.goto(`/?conversation=${conversation.id}`);
      await expect(input(page)).toHaveAttribute("placeholder", "Message 奏…");
      await expect(
        page.locator("header").getByText("奏", { exact: true }),
      ).toBeVisible();
      const bubbles = assistantMessages(page).locator(".character-bubble");
      await expect(bubbles).toHaveCount(6);
      const mixedMessage = assistantMessages(page).nth(2);
      const blocks = mixedMessage.locator("[data-character-block]");
      expect(
        await blocks.evaluateAll((nodes) =>
          nodes.map((el) => el.getAttribute("data-character-block")),
        ),
      ).toEqual([
        "narration",
        "dialogue",
        "narration",
        "dialogue",
        "narration",
        "dialogue",
      ]);
      expect((await blocks.allTextContents()).join("")).toBe(
        mixed.replaceAll("*", ""),
      );
      await expect(
        mixedMessage.locator(".character-bubble").first().locator("p"),
      ).toHaveCount(2);
      const a = (await blocks.nth(0).boundingBox())!,
        b = (await blocks.nth(1).boundingBox())!;
      expect(b.y - a.y - a.height).toBeCloseTo(12, 0);
      const paragraphs = mixedMessage
        .locator(".character-bubble")
        .first()
        .locator("p");
      const p1 = (await paragraphs.nth(0).boundingBox())!,
        p2 = (await paragraphs.nth(1).boundingBox())!;
      expect(p2.y - p1.y - p1.height).toBeCloseTo(10, 0);
      await expect(
        assistantMessages(page).nth(3).locator(".character-bubble"),
      ).toHaveCount(0);
      for (const message of await assistantMessages(page).all()) {
        await expect(message.locator("time")).toHaveCount(1);
        // A single row retains its avatar and article; visual blocks are not messages.
        await expect(message.locator("..")).toHaveAttribute(
          "data-message-id",
          /.+/,
        );
        await expect(message.locator("..").locator(":scope > *")).toHaveCount(
          2,
        );
      }
      for (const narration of await assistantMessages(page)
        .locator(".character-narration")
        .all()) {
        await expect(narration).toHaveCSS(
          "background-color",
          "rgba(0, 0, 0, 0)",
        );
        await expect(narration).toHaveCSS("border-top-width", "0px");
        await expect(narration).toHaveCSS("box-shadow", "none");
      }
      for (const bubble of await bubbles.all()) {
        await expect(bubble).toHaveCSS(
          "background-color",
          "rgb(127, 104, 187)",
        );
        await expect(bubble).toHaveCSS("color", "rgb(255, 255, 255)");
        await expect(bubble).toHaveCSS("border-radius", "10px");
        await expect(bubble).toHaveCSS("padding", "12px 16px");
        await expect(bubble).toHaveCSS("font-size", "16px");
        expect(
          await bubble.evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
      }
      const user = userMessages(page).locator(".message-bubble");
      await expect(user).toHaveCSS(
        "background-color",
        theme === "light" ? "rgb(239, 239, 241)" : "rgb(38, 38, 38)",
      );
      await expect(user).toHaveCSS(
        "color",
        theme === "light" ? "rgb(36, 36, 36)" : "rgb(245, 245, 245)",
      );
      await expect(user).toHaveCSS("padding", "14px 16px");
      await expect(user).toHaveCSS("font-size", "16px");
      await expect(user).toHaveCSS("border-radius", "12px");
      await expect(user).toContainText("*Keep my text literal.*");
      for (const time of await page.locator("time").all()) {
        await expect(time).toHaveCSS("font-size", "12px");
        await expect(time).toHaveAttribute("datetime", /T/);
      }
      for (const type of ["action", "thought", "narration"]) {
        const span = assistantMessages(page)
          .last()
          .locator(`[data-expression="${type}"]`);
        await expect(span).toHaveCSS(
          "color",
          theme === "light" ? "rgb(111, 106, 125)" : "rgb(184, 177, 200)",
        );
        await expect(span).toHaveCSS("font-style", "italic");
      }
      await expect(
        assistantMessages(page).last().locator(".character-narration"),
      ).toHaveCount(3);
      await expect(
        assistantMessages(page).last().locator('[data-expression="dialogue"]'),
      ).toHaveCSS("font-style", "normal");
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: test.info().outputPath(`chat-${theme}-${width}.png`),
      });
      await page
        .getByRole("region", { name: "Conversation history", exact: true })
        .evaluate((el) => {
          el.scrollTop = 0;
        });
      await page.screenshot({
        path: test.info().outputPath(`chat-start-${theme}-${width}.png`),
      });
      await setLanguage(page, "zh-CN");
      await expect(
        page.getByRole("textbox", { name: "你的消息", exact: true }),
      ).toHaveAttribute("placeholder", "给奏发消息…");
    });
  }
}
